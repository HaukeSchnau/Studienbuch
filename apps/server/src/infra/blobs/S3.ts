/**
 * Objects of one bucket behind an S3 API: Scaleway's in previews and beta, Garage in dev. Requests
 * are path-style and signed with SigV4, whose signed SHA-256 of the body has the bucket refuse bytes
 * that arrive altered. Only this server talks to a bucket, and no URL is presigned.
 */
import * as AwsClient from "@distilled.cloud/aws4signer/AwsClient";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Xml from "effect/encoding/Xml";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

export * as S3 from "./S3.ts";

export interface Settings {
  readonly endpoint: URL;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: Redacted.Redacted;
}

/** The bucket didn't answer, or refused. The log says how, without the object's name. */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("S3.Unavailable", {}) {}

export interface Stored {
  readonly key: string;
  readonly bytes: number;
  /** When it was last written, by the bucket's clock. */
  readonly storedAt: DateTime.Utc;
}

/** Every call answers or fails within `deadline`. */
export interface Objects {
  /** Writes the object. `sha256` is the body's, in hex. */
  readonly put: (key: string, body: Uint8Array, sha256: string) => Effect.Effect<void, Unavailable>;
  readonly get: (key: string) => Effect.Effect<Option.Option<Uint8Array>, Unavailable>;
  readonly holds: (key: string) => Effect.Effect<boolean, Unavailable>;
  /**
   * Deleting an object that is gone succeeds. Asks the bucket once: a deletion it didn't confirm may
   * still happen, which a second one that succeeds would hide.
   */
  readonly remove: (key: string) => Effect.Effect<void, Unavailable>;
  /** The objects whose key starts with `folder`. */
  readonly list: (folder: string) => Stream.Stream<Stored, Unavailable>;
}

/**
 * Some calls run while a transaction holds locks, which PostgreSQL ends after 15 s without a
 * statement (`Database.limits`).
 */
const deadline = "10 seconds";

/** The bucket answered with a status that isn't an answer to the call. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "S3.Refused",
  { status: Schema.Int },
) {}

const isRefused = Schema.is(Refused);

/** One object of a listing, as `ListObjectsV2` writes it. */
const Listed = Schema.Struct({
  Key: Schema.String,
  LastModified: Schema.DateTimeUtcFromString,
  Size: Schema.FiniteFromString,
});

const decodeListed = Schema.decodeUnknownEffect(Listed);

/** The text of each child element by its name. */
// S3 answers a listing in XML only, and nothing stable in Effect reads it.
// oxlint-disable-next-line effecttsgo/experimental-api-usage -- see above
const childrenOf = (element: Xml.Element) =>
  Object.fromEntries(
    element.children.flatMap((child) =>
      Predicate.isString(child)
        ? []
        : [[child.name, child.children.filter(Predicate.isString).join("")]],
    ),
  );

/** The bucket, listed `pageSize` objects at a time, at most the 1,000 S3 answers with. */
export const make = Effect.fn("S3.make")(function* (options: Settings, pageSize = 1_000) {
  const { endpoint, bucket, region, accessKeyId, secretAccessKey } = options;
  const root = `${endpoint.href.replace(/\/$/u, "")}/${bucket}`;

  const once = (yield* HttpClient.HttpClient).pipe(
    AwsClient.sign({ service: "s3", region, credentials: { accessKeyId, secretAccessKey } }),
  );

  const client = HttpClient.retryTransient(once, { times: 2 });

  const refused = (response: HttpClientResponse.HttpClientResponse) =>
    Refused.make({ status: response.status });

  const bounded = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.timeout(deadline),
      // The log names the kind of failure and the status, never the URL, which names the object.
      Effect.tapError((error) =>
        Effect.logWarning("The bucket didn't do what it was asked").pipe(
          Effect.annotateLogs({
            failure: error._tag,
            status: isRefused(error) ? error.status : null,
          }),
        ),
      ),
      Effect.mapError(() => Unavailable.make()),
      // A span of these requests would name the object beside the request's account.
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    );

  const urlOf = (key: string) => `${root}/${key}`;

  const page = (folder: string) =>
    Effect.fnUntraced(function* (token: Option.Option<string>) {
      // In the URL, because the signer sends a request's own parameters twice.
      const url = new URL(root);
      url.searchParams.set("list-type", "2");
      url.searchParams.set("prefix", folder);
      url.searchParams.set("max-keys", String(pageSize));

      if (Option.isSome(token)) url.searchParams.set("continuation-token", token.value);

      const response = yield* client.execute(HttpClientRequest.get(url.href));

      if (response.status !== 200) return yield* refused(response);

      const parts = yield* Stream.make(yield* response.text).pipe(
        // oxlint-disable-next-line effecttsgo/experimental-api-usage -- as for `childrenOf`
        Stream.pipeThroughChannel(Xml.decodeString()),
        // oxlint-disable-next-line effecttsgo/experimental-api-usage -- as for `childrenOf`
        Stream.pipeThroughChannel(Xml.elements(["ListBucketResult", "*"])),
        Stream.runCollect,
      );

      const objects = yield* Effect.forEach(
        parts.filter(({ name }) => name === "Contents"),
        (part) => decodeListed(childrenOf(part)),
        { concurrency: 1 },
      );

      const next = parts.find(({ name }) => name === "NextContinuationToken");

      return [
        objects.map(({ Key, LastModified, Size }) => ({
          key: Key,
          bytes: Size,
          storedAt: LastModified,
        })),
        Option.map(Option.fromNullishOr(next), (element) =>
          Option.some(element.children.filter(Predicate.isString).join("")),
        ),
      ] as const;
    }, bounded);

  return {
    put: Effect.fnUntraced(function* (key, body, sha256) {
      const response = yield* client.execute(
        HttpClientRequest.put(urlOf(key)).pipe(
          HttpClientRequest.bodyUint8Array(body, "application/octet-stream"),
          HttpClientRequest.setHeader("x-amz-content-sha256", sha256),
        ),
      );

      if (response.status !== 200) return yield* refused(response);
    }, bounded),

    get: Effect.fnUntraced(function* (key) {
      const response = yield* client.execute(HttpClientRequest.get(urlOf(key)));

      if (response.status === 404) return Option.none<Uint8Array>();

      if (response.status !== 200) return yield* refused(response);

      return Option.some(new Uint8Array(yield* response.arrayBuffer));
    }, bounded),

    holds: Effect.fnUntraced(function* (key) {
      const response = yield* client.execute(HttpClientRequest.head(urlOf(key)));

      if (response.status === 404) return false;

      return response.status === 200 ? true : yield* refused(response);
    }, bounded),

    remove: Effect.fnUntraced(function* (key) {
      const response = yield* once.execute(HttpClientRequest.delete(urlOf(key)));

      // S3 answers 204 for an object that is gone too, and some servers of its API 404.
      if (![200, 204, 404].includes(response.status)) return yield* refused(response);
    }, bounded),

    list: (folder) => Stream.paginate(Option.none<string>(), page(folder)),
  } satisfies Objects;
});

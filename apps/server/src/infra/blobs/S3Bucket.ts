/**
 * The blobs' bucket behind an S3 API (`Ports.Bucket`): Scaleway's in previews and beta, Garage in dev.
 * Requests are path-style and signed with SigV4, whose signed SHA-256 of the body has the bucket
 * refuse bytes that arrive altered. Only this server talks to the bucket, and no URL is presigned.
 */
import * as AwsClient from "@distilled.cloud/aws4signer/AwsClient";
import { SealedBlob } from "@stu/e2ee";
import { Ports } from "@stu/sync/server";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Xml from "effect/encoding/Xml";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

export * as S3Bucket from "./S3Bucket.ts";

/** `pr-12/`, so that previews share a bucket and each sees only its own objects. */
const Prefix = Schema.String.check(Schema.isPattern(/^(?:[A-Za-z0-9._-]+\/)*$/u));

/** Without both, photos are off, because a host has the bucket's settings before its secrets. */
const keys = Config.all({
  accessKeyId: Config.String("S3_ACCESS_KEY_ID"),
  secretAccessKey: Config.Redacted("S3_SECRET_ACCESS_KEY"),
});

/** With the keys, every variable but the prefix is needed. */
const settings = Config.all({
  endpoint: Config.URL("S3_ENDPOINT"),
  region: Config.String("S3_REGION"),
  bucket: Config.String("S3_BUCKET"),
  prefix: Config.schema(Prefix, "S3_PREFIX").pipe(Config.withDefault("")),
});

export type Settings = Config.Success<typeof settings> & Config.Success<typeof keys>;

/**
 * Some calls run while a transaction holds locks, which PostgreSQL ends after 15 s without a
 * statement (`Database.limits`).
 */
const deadline = "10 seconds";

/** The bucket answered with a status that isn't an answer to the call. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "S3Bucket.Refused",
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

const isHash = Schema.is(SealedBlob.Hash);

/** The bucket, listed `pageSize` objects at a time, at most the 1,000 S3 answers with. */
export const make = Effect.fn("S3Bucket.make")(function* (options: Settings, pageSize = 1_000) {
  const { endpoint, bucket, prefix, region, accessKeyId, secretAccessKey } = options;
  const root = `${endpoint.href.replace(/\/$/u, "")}/${bucket}`;
  const folder = `${prefix}blobs/`;

  const client = (yield* HttpClient.HttpClient).pipe(
    AwsClient.sign({ service: "s3", region, credentials: { accessKeyId, secretAccessKey } }),
    HttpClient.retryTransient({ times: 2 }),
  );

  const refused = (response: HttpClientResponse.HttpClientResponse) =>
    Refused.make({ status: response.status });

  const bounded = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.timeout(deadline),
      // The log names the kind of failure and the status, never the URL, which holds a blob's hash.
      Effect.tapError((error) =>
        Effect.logWarning("The bucket didn't do what it was asked").pipe(
          Effect.annotateLogs({
            failure: error._tag,
            status: isRefused(error) ? error.status : null,
          }),
        ),
      ),
      Effect.mapError(() => Ports.BucketUnavailable.make()),
      // A span of these requests would name the object beside the request's account.
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    );

  const objectUrl = (hash: string) => `${root}/${folder}${hash}`;

  const page = Effect.fnUntraced(function* (token: Option.Option<string>) {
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
      objects.flatMap(({ Key, LastModified, Size }) => {
        const hash = Key.slice(folder.length);

        return isHash(hash) ? [{ hash, bytes: Size, storedAt: LastModified }] : [];
      }),
      Option.map(Option.fromNullishOr(next), (element) =>
        Option.some(element.children.filter(Predicate.isString).join("")),
      ),
    ] as const;
  }, bounded);

  return {
    put: Effect.fnUntraced(function* (hash, ct) {
      const response = yield* client.execute(
        HttpClientRequest.put(objectUrl(hash)).pipe(
          HttpClientRequest.bodyUint8Array(ct, "application/octet-stream"),
          HttpClientRequest.setHeader("x-amz-content-sha256", hash),
        ),
      );

      if (response.status !== 200) return yield* refused(response);
    }, bounded),

    get: Effect.fnUntraced(function* (hash) {
      const response = yield* client.execute(HttpClientRequest.get(objectUrl(hash)));

      if (response.status === 404) return Option.none<Uint8Array>();

      if (response.status !== 200) return yield* refused(response);

      return Option.some(new Uint8Array(yield* response.arrayBuffer));
    }, bounded),

    holds: Effect.fnUntraced(function* (hash) {
      const response = yield* client.execute(HttpClientRequest.head(objectUrl(hash)));

      if (response.status === 404) return false;

      return response.status === 200 ? true : yield* refused(response);
    }, bounded),

    remove: Effect.fnUntraced(function* (hash) {
      const response = yield* client.execute(HttpClientRequest.delete(objectUrl(hash)));

      // S3 answers 204 for an object that is gone too, and some servers of its API 404.
      if (![200, 204, 404].includes(response.status)) return yield* refused(response);
    }, bounded),

    list: Stream.paginate(Option.none<string>(), page),
  } satisfies Ports.Bucket;
});

/** The bucket `S3_*` names, or none without its keys. */
export const layer = Layer.effect(
  Ports.BlobStore,
  Effect.gen(function* () {
    const held = yield* Config.option(keys);

    if (Option.isNone(held)) {
      yield* Effect.logInfo("Photos are off, because the bucket's two keys aren't both set");

      return Option.none();
    }

    return Option.some(yield* make({ ...(yield* settings), ...held.value }));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));

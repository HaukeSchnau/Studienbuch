/** The blobs' bucket (`Ports.Bucket`): each object is named by its blob's hash (`S3`). */
import { SealedBlob } from "@stu/e2ee";
import { Ports } from "@stu/sync/server";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { S3 } from "./S3.ts";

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

const isHash = Schema.is(SealedBlob.Hash);

const unavailable = Effect.mapError(() => Ports.BucketUnavailable.make());

/** The bucket, listed `pageSize` objects at a time. */
export const make = Effect.fn("S3Bucket.make")(function* (options: Settings, pageSize?: number) {
  const objects = yield* S3.make(options, pageSize);
  const folder = `${options.prefix}blobs/`;

  return {
    put: (hash, ct) => unavailable(objects.put(`${folder}${hash}`, ct, hash)),
    get: (hash) => unavailable(objects.get(`${folder}${hash}`)),
    holds: (hash) => unavailable(objects.holds(`${folder}${hash}`)),
    remove: (hash) => unavailable(objects.remove(`${folder}${hash}`)),
    list: objects.list(folder).pipe(
      Stream.mapError(() => Ports.BucketUnavailable.make()),
      Stream.map(({ key, ...stored }) => ({ hash: key.slice(folder.length), ...stored })),
      Stream.filter(({ hash }) => isHash(hash)),
    ),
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

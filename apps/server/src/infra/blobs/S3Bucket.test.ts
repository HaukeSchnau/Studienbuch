import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it, layer } from "@effect/vitest";
import { SealedBlob, CryptoSuite } from "@stu/e2ee";
import { Ports } from "@stu/sync/server";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { GarageTesting } from "./GarageTesting.ts";
import { S3Bucket } from "./S3Bucket.ts";

const bucketWith = (env: Readonly<Record<string, string>>) =>
  Layer.build(S3Bucket.layer).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
    Effect.map(Context.get(Ports.BlobStore)),
  );

class Garage extends Context.Service<Garage, Readonly<Record<string, string>>>()(
  "@stu/server/infra/blobs/S3Bucket.test/Garage",
) {}

const garage = Layer.effect(Garage, GarageTesting.start).pipe(
  Layer.provideMerge(Layer.merge(NodeServices.layer, CryptoSuite.layer)),
);

const photo = (text: string) => SealedBlob.seal(new TextEncoder().encode(text)).pipe(Effect.orDie);

describe("S3Bucket on Garage", () => {
  layer(garage, { excludeTestServices: true })((it) => {
    const open = Effect.fnUntraced(function* (changes: Readonly<Record<string, string>> = {}) {
      const store = yield* bucketWith({ ...(yield* Garage), ...changes });

      return yield* Effect.orDie(Effect.fromOption(store));
    });

    it.effect("stores, answers, finds, lists and deletes an object, under its prefix only", () =>
      Effect.gen(function* () {
        const [first, second] = [
          yield* open({ S3_PREFIX: "pr-1/" }),
          yield* open({ S3_PREFIX: "pr-2/" }),
        ];

        const { hash, ct } = yield* photo("board");
        const before = yield* DateTime.now;

        expect([yield* first.holds(hash), Option.isNone(yield* first.get(hash))]).toEqual([
          false,
          true,
        ]);
        yield* first.put(hash, ct);
        // The same bytes again change nothing.
        yield* first.put(hash, ct);

        expect(yield* first.holds(hash)).toBe(true);
        expect(yield* first.get(hash)).toEqual(Option.some(ct));

        const [listed, ...more] = yield* Stream.runCollect(first.list);
        expect([listed?.hash, listed?.bytes, more.length]).toEqual([hash, ct.length, 0]);

        const age = Math.abs(
          DateTime.toEpochMillis(listed?.storedAt ?? DateTime.makeUnsafe(0)) -
            DateTime.toEpochMillis(before),
        );

        expect(age).toBeLessThan(60_000);
        expect([yield* second.holds(hash), yield* Stream.runCollect(second.list)]).toEqual([
          false,
          [],
        ]);

        yield* first.remove(hash);
        yield* first.remove(hash);
        expect([yield* first.holds(hash), yield* Stream.runCollect(first.list)]).toEqual([
          false,
          [],
        ]);
      }).pipe(Effect.scoped),
    );

    it.effect("lists every object over several pages", () =>
      Effect.gen(function* () {
        const env = yield* Garage;

        const bucket = yield* S3Bucket.make(
          {
            endpoint: new URL(env["S3_ENDPOINT"] ?? ""),
            region: "garage",
            bucket: "test",
            prefix: "pages/",
            accessKeyId: env["S3_ACCESS_KEY_ID"] ?? "",
            secretAccessKey: Redacted.make(env["S3_SECRET_ACCESS_KEY"] ?? ""),
          },
          2,
        );

        const photos = yield* Effect.forEach(["a", "b", "c", "d", "e"], photo, { concurrency: 1 });

        for (const { hash, ct } of photos) yield* bucket.put(hash, ct);

        expect((yield* Stream.runCollect(bucket.list)).map(({ hash }) => hash)).toEqual(
          photos.map(({ hash }) => hash).toSorted(),
        );
      }).pipe(Effect.provide(FetchHttpClient.layer)),
    );

    it.effect(
      "fails for bytes that aren't the blob, a wrong key and a bucket that isn't there",
      () =>
        Effect.gen(function* () {
          const { hash, ct } = yield* photo("board");
          const altered = Uint8Array.from(ct);
          altered[50] = (altered[50] ?? 0) ^ 1;
          const bucket = yield* open();
          const wrongKey = yield* open({ S3_SECRET_ACCESS_KEY: "0".repeat(64) });
          const nowhere = yield* open({ S3_BUCKET: "missing" });

          const failures = yield* Effect.forEach(
            [
              bucket.put(hash, altered),
              wrongKey.put(hash, ct),
              wrongKey.holds(hash),
              wrongKey.get(hash),
              nowhere.put(hash, ct),
              Stream.runCollect(nowhere.list),
            ],
            (call) =>
              call.pipe(
                Effect.asVoid,
                Effect.flip,
                Effect.map(({ _tag }) => _tag),
              ),
            { concurrency: 1 },
          );

          expect(new Set(failures)).toEqual(new Set(["BlobStore.BucketUnavailable"]));
          expect(yield* bucket.holds(hash)).toBe(false);
        }).pipe(Effect.scoped),
    );
  });
});

// The bucket may still carry out a deletion it answered with an error. A second one that succeeds
// would hide that from `Blobs`, which then lets a phone upload the photo again in between.
it.effect("sends a deletion once, and a question again", () =>
  Effect.gen(function* () {
    const sent: Array<string> = [];

    const flaky = HttpClient.make((request) => {
      sent.push(request.method);
      const status = sent.filter((method) => method === request.method).length === 1 ? 504 : 200;

      return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status })));
    });

    const bucket = yield* S3Bucket.make({
      endpoint: new URL("https://bucket.example"),
      region: "test",
      bucket: "test",
      prefix: "",
      accessKeyId: "id",
      secretAccessKey: Redacted.make("secret"),
    }).pipe(Effect.provideService(HttpClient.HttpClient, flaky));

    const { hash } = yield* photo("board");
    expect(yield* bucket.remove(hash).pipe(Effect.flip)).toEqual(Ports.BucketUnavailable.make());
    const held = yield* Effect.forkChild(bucket.holds(hash));
    yield* TestClock.adjust("10 seconds");
    expect([yield* Fiber.join(held), sent]).toEqual([true, ["DELETE", "HEAD", "HEAD"]]);
  }).pipe(Effect.provide(CryptoSuite.layer)),
);

describe("S3Bucket.layer", () => {
  const complete = {
    S3_ENDPOINT: "https://s3.fr-par.scw.cloud",
    S3_REGION: "fr-par",
    S3_BUCKET: "photos",
    S3_ACCESS_KEY_ID: "id",
    S3_SECRET_ACCESS_KEY: "secret",
  };

  it.effect("is no bucket until both keys are there, and then refuses a half set one", () =>
    Effect.gen(function* () {
      const { S3_ENDPOINT: _endpoint, ...unplaced } = complete;
      const { S3_ACCESS_KEY_ID: _id, ...halfKeyed } = complete;
      const { S3_SECRET_ACCESS_KEY: _secret, ...keyless } = halfKeyed;

      expect([
        Option.isNone(yield* bucketWith({})),
        Option.isNone(yield* bucketWith(keyless)),
        Option.isNone(yield* bucketWith(halfKeyed)),
        Option.isSome(yield* bucketWith(complete)),
        (yield* Effect.exit(bucketWith(unplaced)))._tag,
        (yield* Effect.exit(bucketWith({ ...complete, S3_PREFIX: "pr-1" })))._tag,
      ]).toEqual([true, true, true, true, "Failure", "Failure"]);
    }).pipe(Effect.scoped),
  );
});

/** The list on a bucket in memory, whose objects a test reads, changes or takes away. */
import { CryptoSuite } from "@stu/e2ee";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { S3 } from "../infra/blobs/S3.ts";
import { DeletionStore } from "./DeletionStore.ts";

export * as DeletionStoreTesting from "./DeletionStoreTesting.ts";

export class Bucket extends Context.Service<
  Bucket,
  {
    /** Bodies by key. */
    readonly objects: Map<string, Uint8Array>;
    /** Which calls fail, by the object's key: every one while the store is down. */
    down: (key: string, call: "read" | "write") => boolean;
  }
>()("@stu/server/restore/DeletionStoreTesting/Bucket") {}

const memory = (bucket: Bucket["Service"]): S3.Objects => {
  const up = <A>(key: string, call: "read" | "write", answer: () => A) =>
    Effect.suspend(() =>
      bucket.down(key, call) ? Effect.fail(S3.Unavailable.make()) : Effect.sync(answer),
    );

  return {
    put: (key, body) => up(key, "write", () => void bucket.objects.set(key, Uint8Array.from(body))),
    get: (key) => up(key, "read", () => Option.fromNullishOr(bucket.objects.get(key))),
    holds: (key) => up(key, "read", () => bucket.objects.has(key)),
    remove: (key) => up(key, "write", () => void bucket.objects.delete(key)),
    list: (folder) =>
      Stream.unwrap(
        up(folder, "read", () =>
          Stream.fromIterable(
            bucket.objects
              .entries()
              .filter(([key]) => key.startsWith(folder))
              .map(([key, body]) => ({
                key,
                bytes: body.length,
                storedAt: DateTime.makeUnsafe(0),
              }))
              .toArray(),
          ),
        ),
      ),
  };
};

/** The key a list is sealed with, one of 32 equal bytes. */
export const key = (byte = 7) => Redacted.make(new Uint8Array(32).fill(byte));

export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const bucket = Bucket.of({ objects: new Map<string, Uint8Array>(), down: () => false });
    const store = yield* DeletionStore.make(memory(bucket), key());

    return Context.make(Bucket, bucket).pipe(
      Context.add(DeletionStore.Service, Option.some(store)),
    );
  }),
).pipe(Layer.provide(CryptoSuite.layer));

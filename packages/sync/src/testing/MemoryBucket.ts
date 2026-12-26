/** `Ports.BlobStore` in memory, whose objects a test reads and changes behind the server's back. */
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Ports } from "../server/Ports.ts";

export * as MemoryBucket from "./MemoryBucket.ts";

export interface Stored {
  readonly ct: Uint8Array;
  readonly storedAt: DateTime.Utc;
}

export class Service extends Context.Service<
  Service,
  {
    readonly objects: Map<string, Stored>;
    /** Runs before each deletion, such as to hold it, or to fail it for one blob. */
    beforeRemove: (hash: string) => Effect.Effect<void, Ports.BucketUnavailable>;
    /** While true, every call fails. */
    down: boolean;
  }
>()("@stu/sync/testing/MemoryBucket/Service") {}

export const layer = Layer.effectContext(
  Effect.sync(() => {
    const state = Service.of({
      objects: new Map<string, Stored>(),
      beforeRemove: () => Effect.void,
      down: false,
    });

    const { objects } = state;

    const up = <A>(effect: Effect.Effect<A, Ports.BucketUnavailable>) =>
      Effect.suspend(() => (state.down ? Effect.fail(Ports.BucketUnavailable.make()) : effect));

    const bucket: Ports.Bucket = {
      put: (hash, ct) =>
        up(
          Effect.map(DateTime.now, (storedAt) => {
            objects.set(hash, { ct: Uint8Array.from(ct), storedAt });
          }),
        ),
      get: (hash) =>
        up(Effect.sync(() => Option.map(Option.fromNullishOr(objects.get(hash)), ({ ct }) => ct))),
      holds: (hash) => up(Effect.sync(() => objects.has(hash))),
      remove: (hash) =>
        up(
          Effect.andThen(
            Effect.suspend(() => state.beforeRemove(hash)),
            Effect.sync(() => void objects.delete(hash)),
          ),
        ),
      list: Stream.unwrap(
        up(
          Effect.sync(() =>
            Stream.fromIterable(
              [...objects].map(([hash, { ct, storedAt }]) => ({
                hash,
                bytes: ct.length,
                storedAt,
              })),
            ),
          ),
        ),
      ),
    };

    return Context.make(Service, state).pipe(Context.add(Ports.BlobStore, Option.some(bucket)));
  }),
);

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it, layer } from "@effect/vitest";
import { CryptoSuite } from "@stu/e2ee";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { GarageTesting } from "../infra/blobs/GarageTesting.ts";
import { DeletionStore } from "./DeletionStore.ts";
import { DeletionStoreTesting } from "./DeletionStoreTesting.ts";

const listWith = (env: Readonly<Record<string, string>>) =>
  Layer.build(DeletionStore.layer).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
    Effect.map(Context.get(DeletionStore.Service)),
  );

const encryptionKey = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));

const id = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";
const other = "0b2f3c52-7f0e-4b7a-9d55-2f1c4cf0a001";
const at = DateTime.makeUnsafe("2027-02-01T10:00:00.123Z");
const listed = { at, entry: DeletionStore.Part.make({ account: "lena", school: "igs" }) } as const;

describe("DeletionStore on Garage", () => {
  layer(NodeServices.layer, { excludeTestServices: true })((it) => {
    it.effect("answers what it sealed, and lists its own objects only", () =>
      Effect.gen(function* () {
        const garage = yield* GarageTesting.start;

        const env = {
          ...Object.fromEntries(
            Object.entries(garage).map(([name, value]) => [`DELETIONS_${name}`, value]),
          ),
          DELETIONS_ENCRYPTION_KEY: encryptionKey(7),
        };

        const list = yield* Effect.orDie(Effect.fromOption(yield* listWith(env)));
        const marker = { at, entries: [{ id, at }] };
        expect([yield* list.get(id), yield* list.marker]).toEqual([Option.none(), Option.none()]);

        yield* list.put(id, listed);
        yield* list.mark(marker);

        expect([yield* list.get(id), yield* list.marker]).toEqual([
          Option.some(listed),
          Option.some(marker),
        ]);
        expect(yield* list.names).toEqual({ ids: new Set([id]), strangers: 0 });

        yield* list.remove(id);

        expect(yield* list.names).toEqual({ ids: new Set(), strangers: 0 });
      }).pipe(Effect.scoped),
    );
  });
});

describe("DeletionStore", () => {
  layer(Layer.merge(DeletionStoreTesting.layer, CryptoSuite.layer))((it) => {
    // Whoever runs the bucket, or has its key alone, must not make the server delete anything.
    it.effect(
      "takes no object that was altered, moved to another name or sealed with another key",
      () =>
        Effect.gen(function* () {
          const { objects } = yield* DeletionStoreTesting.Bucket;
          const list = yield* Effect.orDie(Effect.fromOption(yield* DeletionStore.Service));
          yield* list.put(id, listed);
          const sealed = objects.get(`entries/${id}`) ?? new Uint8Array();

          const answer = (body: Uint8Array, name = id) => {
            objects.set(`entries/${name}`, body);

            return Effect.match(list.get(name), {
              onSuccess: Option.isSome,
              onFailure: ({ _tag }) => _tag,
            });
          };

          const altered = Uint8Array.from(sealed);
          altered[20] = (altered[20] ?? 0) ^ 1;

          expect([
            yield* answer(sealed),
            yield* answer(altered),
            yield* answer(sealed, other),
            yield* answer(new Uint8Array(5)),
            yield* answer(new Uint8Array()),
          ]).toEqual([true, ...Array.from({ length: 4 }, () => "DeletionStore.NotOurs")]);
        }),
    );
  });

  const complete = {
    DELETIONS_S3_ENDPOINT: "https://s3.fr-par.scw.cloud",
    DELETIONS_S3_REGION: "fr-par",
    DELETIONS_S3_BUCKET: "deletions",
    DELETIONS_S3_ACCESS_KEY_ID: "id",
    DELETIONS_S3_SECRET_ACCESS_KEY: "secret",
    DELETIONS_ENCRYPTION_KEY: encryptionKey(7),
  };

  it.effect("is no list until all three keys are there, and then refuses a wrong setting", () =>
    Effect.gen(function* () {
      const without = (name: keyof typeof complete) =>
        Object.fromEntries(Object.entries(complete).filter(([each]) => each !== name));

      const answer = (env: Readonly<Record<string, string>>) =>
        Effect.match(listWith(env), { onSuccess: Option.isSome, onFailure: () => "refused" });

      expect([
        yield* answer({}),
        yield* answer(without("DELETIONS_S3_ACCESS_KEY_ID")),
        yield* answer(without("DELETIONS_S3_SECRET_ACCESS_KEY")),
        yield* answer(without("DELETIONS_ENCRYPTION_KEY")),
        yield* answer(complete),
        yield* answer(without("DELETIONS_S3_BUCKET")),
        yield* answer({ ...complete, DELETIONS_ENCRYPTION_KEY: btoa("short") }),
      ]).toEqual([false, false, false, false, true, "refused", "refused"]);
    }).pipe(Effect.scoped),
  );
});

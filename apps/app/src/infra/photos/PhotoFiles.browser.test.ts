import { assert, it } from "@effect/vitest";
import { Course, Homework, Notebook } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";

import { AccountEngine } from "../runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../runtime/AccountEngineTesting.ts";
import { JpegTesting } from "./JpegTesting.ts";
import { PhotoFiles } from "./PhotoFiles.ts";
import { Photos } from "./Photos.ts";

// The photos come from the engine, whose database needs a browser.

const id = Homework.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff");
const notebook = Notebook.Id.make("nb-lena");

const homework = Schema.decodeSync(Homework.create.args)({
  notebook,
  id,
  courseId: Course.Id.make("c-1"),
  title: "Siehe Foto",
  dueOn: "2026-11-20",
});

it.effect("a photo that never comes is left out, and holds the others back only for a while", () =>
  Effect.gen(function* () {
    const accountId = "photo-files";
    const { result } = yield* AccountEngineTesting.offline(accountId, []);
    const engine = Atom.runtime(AccountEngine.app(accountId));

    const run = <A, E>(effect: Effect.Effect<A, E, AccountEngine.Running>) =>
      result(engine.atom(effect));

    const { ref, ct } = yield* run(
      Photos.seal({ jpeg: JpegTesting.photo(2, 3), width: 16, height: 24 }),
    );

    const elsewhere = { ...ref, blob: "a".repeat(64) };

    yield* run(
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.mutateAll([
          SyncClient.call(Homework.create, homework),
          SyncClient.call(
            Homework.addPhoto,
            { notebook, id, photo: ref },
            { blobs: [{ hash: ref.blob, key: ref.key, ct }] },
          ),
        ]),
      ),
    );

    const sizes = ({ found, asked, again }: PhotoFiles.Read) => ({
      asked,
      again,
      found: [...found].map(([blob, { width, height }]) => [blob, width, height]),
    });

    // As it is stored, before a phone turns it upright.
    const here = { again: true, found: [[ref.blob, 24, 16]] };
    // Offline it waits for none.
    assert.deepStrictEqual(sizes(yield* run(PhotoFiles.read([elsewhere, ref]))), {
      ...here,
      asked: false,
    });

    // It arrives while the read waits for the one before it.
    let asked = false;

    // The engine runs on the real clock.
    const online = PhotoFiles.read([elsewhere, ref, elsewhere], Duration.millis(200)).pipe(
      Effect.updateService(SyncClient.Service, (sync) => ({
        ...sync,
        file: (wanted) =>
          Effect.suspend(() => {
            if (wanted.blob !== ref.blob || asked) return sync.file(wanted);
            asked = true;

            return Effect.succeed({ _tag: "Coming" as const });
          }),
        status: {
          ...sync.status,
          get: Effect.map(sync.status.get, (now) => ({ ...now, connection: "online" as const })),
        },
      })),
    );

    assert.deepStrictEqual(sizes(yield* run(online)), { ...here, asked: true });

    // The database fails on one of them, and the others still make the file.
    const broken = PhotoFiles.read([elsewhere, ref]).pipe(
      Effect.updateService(SyncClient.Service, (sync) => ({
        ...sync,
        file: (wanted) =>
          wanted.blob === ref.blob
            ? sync.file(wanted)
            : Effect.fail(
                SqlError.SqlError.make({
                  reason: SqlError.UnknownError.make({ cause: "corrupt" }),
                }),
              ),
      })),
    );

    assert.deepStrictEqual(sizes(yield* run(broken)), { ...here, asked: false });
  }).pipe(Effect.scoped),
);

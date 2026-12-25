/**
 * What a student sees of a photo when something goes wrong, on real devices and the real server
 * engine. The simulation covers that photos converge.
 */
import { PgliteClient } from "@effect/sql-pglite";
import { describe, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { SyncClient } from "../client/SyncClient.ts";
import type { Attachments } from "../definition/Attachments.ts";
import { Blobs } from "../server/Blobs.ts";
import { Listener } from "../server/Listener.ts";
import { MemoryBucket } from "../testing/MemoryBucket.ts";
import { Planner } from "./Planner.ts";
import { Recorder } from "./Recorder.ts";
import { World } from "./World.ts";

const pglite = Recorder.shared(
  Layer.provideMerge(
    Listener.layer(PgliteClient.PgliteClient, (payload) => payload),
    PgliteClient.layer({}),
  ),
);

const notebook = World.accounts.lena;
const id = Planner.NoteId.make("note-1");

/** Lena's two phones with one note, and time that passes once the server answered. */
const phones = Effect.gen(function* () {
  const world = yield* World.make;
  const [a, b] = [world.devices.get("a"), world.devices.get("b")];

  if (a === undefined || b === undefined) return yield* Effect.die("Lena has two phones");

  /** Lets time pass once the server answered until `read` is `expected`, for up to 90 seconds. */
  const settles = Effect.fnUntraced(function* <A>(read: Effect.Effect<A>, expected: A) {
    for (let tick = 0; tick < 900 && !Equal.equals(yield* read, expected); tick++) {
      yield* world.quiet;
      yield* TestClock.adjust("100 millis");
    }

    expect(yield* read).toEqual(expected);
  });

  const on = <A, E>(
    phone: World.Device,
    run: (sync: SyncClient.Interface) => Effect.Effect<A, E>,
  ) => Effect.flatten(phone.engine(Effect.flatMap(SyncClient.Service, run))).pipe(Effect.orDie);

  const note = (phone: World.Device) =>
    phone.sql(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.map(
          Effect.orDie(sql<{ readonly title: string; readonly photos: number }>`
            select data ->> '$.title' as title,
              coalesce(json_array_length(data, '$.attachments'), 0) as photos
            from sync_row_view where tbl = ${Planner.Note.name}
          `),
          (rows) => rows.map(({ title, photos }) => `${title} ${photos}`),
        ),
      ),
    );

  /** The phones' notes, once nothing waits to be sent or loaded. */
  const settled = (...these: ReadonlyArray<World.Device>) =>
    Effect.forEach(these, (phone) => Effect.zip(note(phone), phone.idle), { concurrency: 1 }).pipe(
      Effect.map((read) =>
        read.every(([, idle]) => idle) ? read.flatMap(([notes]) => notes) : ["busy"],
      ),
    );

  const both = settled(a, b);

  const refused = (phone: World.Device) => Effect.orDie(phone.sql(SyncClient.refusals.run()));

  const file = (phone: World.Device, ref: Attachments.Ref) =>
    Effect.map(
      on(phone, (sync) => sync.file(ref)),
      ({ _tag }) => _tag,
    );

  // The course the notes are for comes with the first pull.
  yield* settles(
    a.sql(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.map(
          Effect.orDie(sql`
            select 1 from sync_row_view where tbl = ${Planner.Offer.name} and id = 'course-de'
          `),
          (rows) => rows.length,
        ),
      ),
    ),
    1,
  );
  yield* on(a, (sync) =>
    sync.mutate(Planner.choose, { notebook, school: World.school, courses: ["course-de"] }),
  );
  yield* on(a, (sync) =>
    sync.mutate(Planner.add, { notebook, id, course: "course-de", title: "one" }),
  );
  yield* settles(both, ["one 0", "one 0"]);

  return { world, a, b, settles, on, note, settled, both, refused, file };
});

const later = Layer.fresh(TestClock.layer());

describe("Photos", () => {
  layer(pglite)((it) => {
    it.effect(
      "a full quota refuses the photo alone, and a new try goes through once there is room",
      () =>
        Effect.gen(function* () {
          const { world, a, b, settles, on, note, both, refused } = yield* phones;

          const quota = (bytes: number) =>
            world.server(
              Effect.flatMap(SqlClient.SqlClient, (sql) =>
                Effect.orDie(sql`
                insert into blob (hash, account_id, bytes)
                values ('full', 'lena', ${bytes})
                on conflict (hash, account_id) do update set bytes = excluded.bytes
              `),
              ),
            );

          yield* quota(Blobs.quotaBytes);
          const { sealed, ref } = yield* world.photograph("the board");

          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
          yield* on(a, (sync) => sync.mutate(Planner.rename, { notebook, id, title: "two" }));
          expect(yield* note(a)).toEqual(["two 1"]);
          yield* settles(both, ["two 0", "two 0"]);

          const [refusal, ...others] = yield* refused(a);

          expect([refusal?.name, refusal?.reason._tag, others.length]).toEqual([
            Planner.attach.name,
            "SyncClient.BlobQuotaFull",
            0,
          ]);
          expect(a.blobsLost()).toBe(0);

          if (refusal === undefined) return;

          // An account that may store none hears that instead, however little it has stored.
          world.allowBlobs(0);
          yield* on(a, (sync) => sync.redo(refusal));
          yield* settles(both, ["two 0", "two 0"]);
          const [again] = yield* refused(a);
          expect(again?.reason._tag).toBe("SyncClient.BlobNotAllowed");

          if (again === undefined) return;

          world.allowBlobs(Blobs.quotaBytes);
          yield* quota(0);
          yield* on(a, (sync) => sync.redo(again));
          yield* settles(both, ["two 1", "two 1"]);
          expect(yield* refused(a)).toEqual([]);
          expect(yield* on(b, (sync) => sync.file(ref))).toEqual(
            SyncClient.File.Here({ bytes: new TextEncoder().encode("the board") }),
          );
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("a photo shows from its command on, and the other phone says it is coming", () =>
      Effect.gen(function* () {
        const { world, a, b, settles, on, both, file } = yield* phones;
        const bucket = yield* world.server(MemoryBucket.Service);
        yield* a.faults.setOffline(true);
        const { sealed, ref } = yield* world.photograph("worksheet");

        yield* on(a, (sync) =>
          sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
        );
        yield* a.crash;
        expect([yield* file(a, ref), yield* file(b, ref)]).toEqual(["Here", "Coming"]);

        yield* a.faults.setOffline(false);
        yield* settles(both, ["one 1", "one 1"]);
        expect(yield* file(b, ref)).toBe("Here");

        // A photo whose object the bucket lost: b has it no more, and says so.
        yield* b.sql(
          Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.orDie(sql`delete from sync_blob`)),
        );
        bucket.objects.delete(sealed.hash);

        expect(yield* file(b, ref)).toBe("Coming");
        yield* settles(file(b, ref), "Missing");
      }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("an account that may add no more keeps its photos, also on a new phone", () =>
      Effect.gen(function* () {
        const { world, a, b, settles, on, settled, both, refused, file } = yield* phones;
        yield* b.faults.setOffline(true);
        const [board, sheet] = [yield* world.photograph("board"), yield* world.photograph("sheet")];

        for (const { sealed, ref } of [board, sheet]) {
          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
        }

        yield* settles(settled(a), ["one 2"]);
        world.allowBlobs(0);

        // This phone sees both for the first time, and takes one off.
        yield* b.faults.setOffline(false);
        yield* settles(both, ["one 2", "one 2"]);
        expect([yield* file(b, board.ref), yield* file(b, sheet.ref)]).toEqual(["Here", "Here"]);
        yield* on(b, (sync) => sync.mutate(Planner.detach, { notebook, id, blob: board.ref.blob }));
        yield* settles(both, ["one 1", "one 1"]);
        expect([yield* file(a, sheet.ref), yield* refused(a), yield* refused(b)]).toEqual([
          "Here",
          [],
          [],
        ]);
      }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("an account that may add no more takes a deleted note back without its photo", () =>
      Effect.gen(function* () {
        const { world, a, b, settles, on, settled, both, refused } = yield* phones;
        const { sealed, ref } = yield* world.photograph("board");

        yield* on(a, (sync) =>
          sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
        );
        yield* settles(both, ["one 1", "one 1"]);

        // One phone deletes the note, and never saw the text the other gave it.
        yield* a.faults.setOffline(true);
        yield* on(a, (sync) => sync.mutate(Planner.remove, { notebook, id }));
        yield* on(b, (sync) => sync.mutate(Planner.rename, { notebook, id, title: "two" }));
        yield* settles(settled(b), ["two 1"]);
        yield* a.faults.setOffline(false);
        yield* settles(both, []);

        const [kept] = yield* Effect.orDie(a.sql(SyncClient.replaced.run()));
        expect(kept?.part).toEqual([]);

        if (kept === undefined) return;

        // Weeks later the server has deleted the photo, which the phone still holds for the card.
        const bucket = yield* world.server(MemoryBucket.Service);
        bucket.objects.delete(sealed.hash);
        yield* world.server(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            Effect.orDie(sql`delete from blob where hash = ${sealed.hash}`),
          ),
        );
        world.allowBlobs(0);

        yield* on(a, (sync) => sync.restore(kept));
        yield* settles(both, ["two 0", "two 0"]);
        expect([yield* refused(a), a.blobsLost()]).toEqual([[], 0]);
      }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect(
      "a command whose photo no device holds any more is refused, and nothing waits behind it",
      () =>
        Effect.gen(function* () {
          const { world, a, settles, on, both, refused } = yield* phones;
          yield* a.faults.setOffline(true);
          const { sealed, ref } = yield* world.photograph("lost");

          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
          yield* on(a, (sync) => sync.mutate(Planner.rename, { notebook, id, title: "two" }));
          yield* a.sql(
            Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.orDie(sql`delete from sync_blob`)),
          );
          yield* a.faults.setOffline(false);
          yield* settles(both, ["two 0", "two 0"]);

          expect((yield* refused(a)).map(({ reason }) => reason._tag)).toEqual([
            "SyncClient.BlobLost",
          ]);
          // The app reports this one, because only a bug causes it.
          expect(a.blobsLost()).toBe(1);
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("a mutator that puts its new photo into no row dies and queues nothing", () =>
      Effect.gen(function* () {
        const { world, a, on, note } = yield* phones;
        const { sealed } = yield* world.photograph("unused");

        const exit = yield* a.engine(
          Effect.flatMap(SyncClient.Service, (sync) =>
            sync.mutate(Planner.rename, { notebook, id, title: "two" }, { blobs: [sealed] }),
          ),
        );

        expect([exit._tag, yield* note(a)]).toEqual(["Failure", ["one 0"]]);
        expect((yield* on(a, (sync) => sync.status.get)).waiting).toBe(0);
      }).pipe(Effect.scoped, Effect.provide(later)),
    );
  });
});

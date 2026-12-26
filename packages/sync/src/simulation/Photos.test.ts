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

    it.effect.each([
      { why: "an account that may add no more", bytes: 0, takesOff: false },
      {
        why: "a student who takes the photo off again, with a full storage,",
        bytes: 1,
        takesOff: true,
      },
    ])("$why gets a deleted note back without its photo", ({ bytes, takesOff }) =>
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
        world.allowBlobs(bytes);

        yield* a.faults.setOffline(true);
        yield* on(a, (sync) => sync.restore(kept));

        if (takesOff) {
          yield* on(a, (sync) => sync.mutate(Planner.detach, { notebook, id, blob: ref.blob }));
        }

        yield* a.faults.setOffline(false);
        yield* settles(both, ["two 0", "two 0"]);
        expect([yield* refused(a), a.blobsLost()]).toEqual([[], 0]);
      }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("a restore refused for one photo leaves out another that was taken off since", () =>
      Effect.gen(function* () {
        const { world, a, b, settles, on, settled, both, refused, file } = yield* phones;
        const board = yield* world.photograph("board");
        const sheet = yield* world.photograph("sheet");

        for (const { sealed, ref } of [board, sheet]) {
          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
        }

        yield* settles(both, ["one 2", "one 2"]);
        yield* a.faults.setOffline(true);
        yield* on(a, (sync) => sync.mutate(Planner.remove, { notebook, id }));
        yield* on(b, (sync) => sync.mutate(Planner.rename, { notebook, id, title: "two" }));
        yield* settles(settled(b), ["two 2"]);
        yield* a.faults.setOffline(false);
        yield* settles(both, []);
        const [kept] = yield* Effect.orDie(a.sql(SyncClient.replaced.run()));

        // Weeks later the server has one of them no more, and no room to take it again.
        const bucket = yield* world.server(MemoryBucket.Service);
        bucket.objects.delete(board.sealed.hash);
        yield* world.server(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            Effect.orDie(sql`delete from blob where hash = ${board.sealed.hash}`),
          ),
        );
        world.allowBlobs(1);

        if (kept === undefined) return yield* Effect.die("The deleted note has a card");
        yield* a.faults.setOffline(true);
        yield* on(a, (sync) => sync.restore(kept));
        yield* on(a, (sync) => sync.mutate(Planner.detach, { notebook, id, blob: sheet.ref.blob }));
        yield* a.faults.setOffline(false);
        yield* settles(
          Effect.map(refused(a), (all) => all.map(({ reason }) => reason._tag)),
          // The planner refuses to take a photo off a note that is gone.
          ["SyncClient.BlobQuotaFull", "Tx.RowMissing"],
        );

        const [refusal] = yield* refused(a);
        world.allowBlobs(Blobs.quotaBytes);

        if (refusal === undefined) return;
        yield* on(a, (sync) => sync.redo(refusal));
        yield* settles(both, ["two 1", "two 1"]);
        expect(yield* file(b, board.ref)).toBe("Here");
      }).pipe(Effect.scoped, Effect.provide(later)),
    );

    // A replaced text's card holds no photos, so only the deleted note's own card can bring them back.
    it.effect.each(["two", "three"])(
      "a text of a deleted note, replaced before by one phone and then %s, brings its photo back",
      (title) =>
        Effect.gen(function* () {
          const { world, a, b, settles, on, settled, both, refused, file } = yield* phones;
          const { sealed, ref } = yield* world.photograph("board");
          const replaced = Effect.orDie(a.sql(SyncClient.replaced.run()));

          const data = (phone: World.Device) =>
            phone.sql(
              Effect.flatMap(SqlClient.SqlClient, (sql) =>
                Effect.map(
                  Effect.orDie(sql<{ readonly data: string }>`
                    select data from sync_row_view where tbl = ${Planner.Note.name}
                  `),
                  (rows) => rows.map((row) => row.data),
                ),
              ),
            );

          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
          yield* settles(both, ["one 1", "one 1"]);

          /** What one phone does offline, while the other gives the note a title. */
          const meanwhile = Effect.fnUntraced(function* (
            run: (sync: SyncClient.Interface) => Effect.Effect<unknown, unknown>,
            theirs: string,
          ) {
            yield* a.faults.setOffline(true);
            yield* on(a, run);
            yield* on(b, (sync) => sync.mutate(Planner.rename, { notebook, id, title: theirs }));
            yield* settles(settled(b), [`${theirs} 1`]);
            yield* a.faults.setOffline(false);
          });

          yield* meanwhile(
            (sync) => sync.mutate(Planner.rename, { notebook, id, title: "mine" }),
            "two",
          );
          yield* settles(both, ["mine 1", "mine 1"]);
          // Later than the card, which shows the note as it was with its text.
          yield* on(a, (sync) => sync.mutate(Planner.toggle, { notebook, id, done: "2026-12-25" }));
          yield* settles(both, ["mine 1", "mine 1"]);
          yield* meanwhile((sync) => sync.mutate(Planner.remove, { notebook, id }), title);
          yield* settles(both, []);

          const kept = yield* replaced;
          expect(kept.map(({ part }) => part)).toEqual([["title"], []]);
          const [text] = kept;

          if (text === undefined) return;
          yield* on(a, (sync) => sync.restore(text));
          yield* settles(both, ["two 1", "two 1"]);
          expect((yield* data(a)).map((row) => JSON.parse(row))).toEqual([
            { ...text.row, attachments: [ref] },
          ]);
          expect([yield* file(a, ref), yield* file(b, ref), yield* refused(a)]).toEqual([
            "Here",
            "Here",
            [],
          ]);
          // The other text still waits for the student, and the same one was decided about.
          expect((yield* replaced).map(({ row }) => row["title"])).toEqual(
            title === "two" ? [] : [title],
          );
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect.each(["taken off", "deleted with its note"])(
      "a refused photo that was %s before the server answered gets no card",
      (how) =>
        Effect.gen(function* () {
          const { world, a, settles, on, both, refused, file } = yield* phones;
          const { sealed, ref } = yield* world.photograph("board");
          world.allowBlobs(0);

          yield* a.faults.setOffline(true);
          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
          yield* on(a, (sync) =>
            how === "taken off"
              ? sync.mutate(Planner.detach, { notebook, id, blob: ref.blob })
              : sync.mutate(Planner.remove, { notebook, id }),
          );
          yield* a.faults.setOffline(false);
          yield* settles(both, how === "taken off" ? ["one 0", "one 0"] : []);

          expect([yield* refused(a), a.blobsLost()]).toEqual([[], 0]);
          // Its file goes with the first pull after the week a restore of the server may ask for it.
          yield* TestClock.adjust("8 days");
          yield* Effect.forkScoped(on(a, (sync) => sync.refresh));
          yield* settles(file(a, ref), "Coming");
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect.each(["note-1", "note-2"])(
      "a photo on two notes, taken off %s, keeps its card for the other",
      (from) =>
        Effect.gen(function* () {
          const { world, a, settles, on, both, refused } = yield* phones;
          const { sealed, ref } = yield* world.photograph("board");
          const other = Planner.NoteId.make("note-2");
          world.allowBlobs(0);

          yield* a.faults.setOffline(true);
          yield* on(a, (sync) =>
            sync.mutate(Planner.add, { notebook, id: other, course: "course-de", title: "one" }),
          );

          for (const each of [id, other]) {
            yield* on(a, (sync) =>
              sync.mutate(Planner.attach, { notebook, id: each, photo: ref }, { blobs: [sealed] }),
            );
          }

          yield* on(a, (sync) =>
            sync.mutate(Planner.detach, {
              notebook,
              id: Planner.NoteId.make(from),
              blob: ref.blob,
            }),
          );
          yield* a.faults.setOffline(false);
          yield* settles(both, ["one 0", "one 0", "one 0", "one 0"]);

          expect((yield* refused(a)).map(({ args }) => args)).toMatchObject([
            { id: from === "note-1" ? "note-2" : "note-1" },
          ]);
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("a refused photo keeps its card while the device shows no row of its note", () =>
      Effect.gen(function* () {
        const { world, a, settles, on, refused, file } = yield* phones;
        const { sealed, ref } = yield* world.photograph("board");
        world.allowBlobs(0);

        yield* a.faults.setOffline(true);
        yield* on(a, (sync) =>
          sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
        );
        // As while a deletion from another device lies over it.
        yield* a.sql(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            Effect.orDie(
              Effect.andThen(
                sql`delete from pending_row`,
                sql`delete from base_row where id = ${id}`,
              ),
            ),
          ),
        );
        yield* a.faults.setOffline(false);
        yield* settles(
          Effect.map(refused(a), (all) => all.map(({ name }) => name)),
          [Planner.attach.name],
        );
        expect(yield* file(a, ref)).toBe("Here");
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

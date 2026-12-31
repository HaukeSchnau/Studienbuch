/**
 * What a student sees of a photo when something goes wrong, on real devices and the real server
 * engine. The simulation covers that photos converge.
 */
import { PgliteClient } from "@effect/sql-pglite";
import { describe, expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { SyncClient } from "../client/SyncClient.ts";
import { Attachments } from "../definition/Attachments.ts";
import { Restore } from "../definition/Restore.ts";
import { Blobs } from "../server/Blobs.ts";
import { Listener } from "../server/Listener.ts";
import { SyncWriter } from "../server/SyncWriter.ts";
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
    let now = yield* read;

    for (let tick = 0; tick < 900 && !Equal.equals(now, expected); tick++) {
      yield* world.quiet;
      yield* TestClock.adjust("100 millis");
      now = yield* read;
    }

    // Not read again: a phone at rest may have begun its next round by then.
    expect(now).toEqual(expected);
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

  /** How many courses the school offers, as the phone knows. */
  const offered = (phone: World.Device) =>
    phone.sql(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        Effect.map(
          Effect.orDie(sql`select 1 from sync_row_view where tbl = ${Planner.Offer.name}`),
          (rows) => rows.length,
        ),
      ),
    );

  // The courses the notes are for come with the first pull.
  yield* settles(offered(a), World.offered.length);
  yield* on(a, (sync) =>
    sync.mutate(Planner.choose, { notebook, school: World.school, courses: ["course-de"] }),
  );
  yield* on(a, (sync) =>
    sync.mutate(Planner.add, { notebook, id, course: "course-de", title: "one" }),
  );
  yield* settles(both, ["one 0", "one 0"]);

  return { world, a, b, settles, on, note, settled, both, refused, file, offered };
});

const later = Layer.fresh(TestClock.layer());

/** A note as the student sees it, its photos by letter, and nothing once they deleted it. */
type Seen = { readonly title: string; readonly photos: string } | undefined;

/** What each step makes of the note. One that would change nothing can't be taken. */
const steps = {
  "add C": ({ title, photos }) => ({ title, photos: photos.replace(/C?$/u, "C") }),
  "remove A": ({ title, photos }) => ({ title, photos: photos.replace("A", "") }),
  "remove B": ({ title, photos }) => ({ title, photos: photos.replace("B", "") }),
  rename: ({ photos }) => ({ title: "mine", photos }),
  delete: () => undefined,
} satisfies Record<string, (note: NonNullable<Seen>) => Seen>;

type Step = keyof typeof steps;

const allSteps = ["add C", "remove A", "remove B", "rename", "delete"] as const;

const after = (note: Seen, step: Step): ReadonlyArray<Seen> => {
  const next = note === undefined ? note : steps[step](note);

  return Equal.equals(note, next) ? [] : [next];
};

const turns = [0, 1, 2] as const;

type Turn = (typeof turns)[number];

/** What one phone does to a note. b gives one that is gone back with its title. */
const moves = [
  { by: "b", does: "title" },
  { by: "b", does: "photo" },
  { by: "b", does: "delete" },
  // The question stood before a last reconnected, and the answer comes after.
  { by: "b", does: "asked delete" },
  { by: "a", does: "title" },
  { by: "a", does: "photo" },
  { by: "a", does: "delete" },
  { by: "a", does: "asked delete" },
] as const;

/** After which steps the phone that is offline reconnects for a moment. */
const patterns: ReadonlyArray<{ readonly when: string; readonly syncs: ReadonlyArray<Turn> }> = [
  { when: "only at the end", syncs: [] },
  { when: "after the first step", syncs: [0] },
  { when: "after the second step", syncs: [1] },
  { when: "after each step", syncs: [0, 1] },
];

const starts = patterns.flatMap((pattern) => [
  { ...pattern, starts: "b" },
  { ...pattern, starts: "a" },
]);

/** What a refused command says of its note. */
const decodeRefused = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      args: Schema.Struct({
        id: Schema.optional(Schema.String),
        title: Schema.optional(Schema.String),
        photo: Schema.optional(Schema.Struct({ blob: Schema.String })),
        row: Schema.optional(Restore.Stored),
      }),
    }),
  ),
);

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.String, data: Schema.fromJsonString(Restore.Stored) })),
);

/** What a note holds, its title and its photos by blob, or one text alone. */
const valuesOf = (row: Restore.Stored | undefined, part: Restore.Part = []) => {
  if (row === undefined) return new Set<string>();
  const { title } = row;
  const photos = part.length === 0 ? Attachments.hashesOf(JSON.stringify(row)) : [];

  return new Set([...(Predicate.isString(title) ? [title] : []), ...photos]);
};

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

    // The phone deletes the note before it could load the photo, which no note names from then on.
    it.effect.each([
      { note: "still gone", back: false },
      { note: "back without it", back: true },
    ])(
      "a photo this phone deleted unseen is on its card, and returns to a note $note",
      ({ back }) =>
        Effect.gen(function* () {
          const { world, a, b, settles, on, settled, both, refused, file } = yield* phones;
          const { sealed, ref } = yield* world.photograph("board");
          const kept = Effect.orDie(a.sql(SyncClient.replaced.run()));

          yield* a.faults.setOffline(true);
          yield* on(a, (sync) => sync.mutate(Planner.remove, { notebook, id }));
          yield* on(b, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
          yield* settles(settled(b), ["one 1"]);
          yield* a.faults.setOffline(false);
          yield* settles(both, []);
          yield* settles(file(a, ref), "Here");

          if (back) {
            yield* on(b, (sync) =>
              sync.mutate(Planner.add, { notebook, id, course: "course-de", title: "one" }),
            );
            yield* settles(both, ["one 0", "one 0"]);
          }

          const [card] = yield* kept;
          expect(card?.part).toEqual([]);

          if (card === undefined) return;
          yield* on(a, (sync) => sync.restore(card));
          yield* settles(both, ["one 1", "one 1"]);
          expect([yield* file(b, ref), yield* kept, yield* refused(a)]).toEqual(["Here", [], []]);
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    // The photo is added offline, and the other phone deletes the note before that arrives. The note
    // returns as the student saw it at the press, not as it was on the card.
    it.effect("a photo added again to a note that is deleted meanwhile brings back that note", () =>
      Effect.gen(function* () {
        const { world, a, b, settles, on, settled, both } = yield* phones;
        const { sealed, ref } = yield* world.photograph("board");

        yield* a.faults.setOffline(true);
        yield* on(a, (sync) => sync.mutate(Planner.remove, { notebook, id }));
        yield* on(b, (sync) =>
          sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
        );
        yield* settles(settled(b), ["one 1"]);
        yield* a.faults.setOffline(false);
        yield* settles(both, []);
        yield* on(b, (sync) =>
          sync.mutate(Planner.add, { notebook, id, course: "course-de", title: "three" }),
        );
        yield* settles(both, ["three 0", "three 0"]);

        const [card] = yield* Effect.orDie(a.sql(SyncClient.replaced.run()));
        expect(card?.row["title"]).toBe("one");

        if (card === undefined) return;
        yield* a.faults.setOffline(true);
        yield* on(a, (sync) => sync.restore(card));
        yield* on(b, (sync) => sync.mutate(Planner.remove, { notebook, id }));
        yield* settles(settled(b), []);
        yield* a.faults.setOffline(false);
        yield* settles(both, ["three 1", "three 1"]);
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
          const { world, a, settles, on, both, refused } = yield* phones;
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

    // Every sequence of up to three steps, each on a note of its own. The server lost photo A, and its
    // storage is full until every card is tried again.
    it.effect.each(allSteps)(
      "what a student last saw is on the note or its card, and nothing they removed: taken back, %s",
      (first) =>
        Effect.gen(function* () {
          const { world, a, b, settles, on, refused } = yield* phones;
          const letters = new Map<string, string>();
          const back: Seen = { title: "theirs", photos: "AB" };

          const runs = after(back, first).flatMap((one) => [
            { taken: [first], last: one },
            ...allSteps.flatMap((second) =>
              after(one, second).map((last) => ({ taken: [first, second], last })),
            ),
          ]);

          yield* on(a, (sync) =>
            sync.mutate(Planner.choose, { notebook, school: World.school, courses: World.offered }),
          );

          const notes = yield* Effect.forEach(
            runs,
            (run, index) =>
              Effect.gen(function* () {
                const noteId = Planner.NoteId.make(`note-of-${index}`);
                const course = World.offered[index % World.offered.length] ?? "course-de";
                yield* on(a, (sync) =>
                  sync.mutate(Planner.add, { notebook, id: noteId, course, title: "one" }),
                );

                const photo = Effect.fnUntraced(function* (letter: string) {
                  const taken = yield* world.photograph(`${letter} ${index}`);
                  letters.set(taken.ref.blob, letter);

                  return {
                    hash: taken.sealed.hash,
                    add: on(a, (sync) =>
                      sync.mutate(
                        Planner.attach,
                        { notebook, id: noteId, photo: taken.ref },
                        { blobs: [taken.sealed] },
                      ),
                    ),
                    remove: on(a, (sync) =>
                      sync.mutate(Planner.detach, { notebook, id: noteId, blob: taken.ref.blob }),
                    ),
                  };
                });

                const [A, B, C] = [yield* photo("A"), yield* photo("B"), yield* photo("C")];
                yield* A.add;
                yield* B.add;

                const rename = (phone: World.Device, title: string) =>
                  on(phone, (sync) => sync.mutate(Planner.rename, { notebook, id: noteId, title }));

                const remove = on(a, (sync) =>
                  sync.mutate(Planner.remove, { notebook, id: noteId }),
                );

                const take: Record<Step, Effect.Effect<unknown>> = {
                  "add C": C.add,
                  "remove A": A.remove,
                  "remove B": B.remove,
                  rename: rename(a, "mine"),
                  delete: remove,
                };

                return {
                  ...run,
                  id: noteId,
                  lost: A.hash,
                  renamed: rename(b, "theirs"),
                  remove,
                  take,
                };
              }),
            { concurrency: 1 },
          );

          const lettersIn = (json: string) =>
            [...letters].flatMap(([hash, letter]) => (json.includes(hash) ? [letter] : []));

          const rows = (phone: World.Device) =>
            phone.sql(
              Effect.flatMap(SqlClient.SqlClient, (sql) =>
                Effect.map(
                  Effect.orDie(sql<{
                    readonly id: string;
                    readonly title: string;
                    readonly data: string;
                  }>`
                    select id, data ->> '$.title' as title, data from sync_row_view
                    where tbl = ${Planner.Note.name}
                  `),
                  (all) =>
                    new Map(
                      all.map((row) => [
                        row.id,
                        { title: row.title, photos: lettersIn(row.data).sort().join("") },
                      ]),
                    ),
                ),
              ),
            );

          const alike = Effect.all([rows(a), rows(b), a.idle, b.idle], { concurrency: 1 }).pipe(
            Effect.map(
              ([here, there, ...idle]) => idle.every(Boolean) && Equal.equals(here, there),
            ),
          );

          yield* settles(alike, true);
          yield* a.faults.setOffline(true);

          for (const { remove, renamed } of notes) yield* Effect.andThen(remove, renamed);
          yield* settles(
            Effect.map(Effect.zip(rows(b), b.idle), ([, idle]) => idle),
            true,
          );
          yield* a.faults.setOffline(false);
          yield* settles(alike, true);

          const bucket = yield* world.server(MemoryBucket.Service);

          for (const { lost } of notes) {
            bucket.objects.delete(lost);
            yield* world.server(
              Effect.flatMap(SqlClient.SqlClient, (sql) =>
                Effect.orDie(sql`delete from blob where hash = ${lost}`),
              ),
            );
          }

          world.allowBlobs(1);
          yield* a.faults.setOffline(true);

          for (const card of yield* Effect.orDie(a.sql(SyncClient.replaced.run()))) {
            yield* on(a, (sync) => sync.restore(card));
          }

          for (const { take, taken } of notes) {
            for (const step of taken) yield* take[step];
          }

          yield* a.faults.setOffline(false);
          yield* settles(alike, true);

          const cards = yield* refused(a);
          const there = yield* rows(a);

          // What brings a note or a photo back: the planner also refuses to change a note that is gone.
          const brought = (noteId: string) =>
            cards.flatMap(({ name, args }) => {
              const json = JSON.stringify(args);

              return name !== Planner.detach.name && json.includes(`"${noteId}"`)
                ? lettersIn(json)
                : [];
            });

          expect(
            notes.map(({ id: noteId, taken }) => [
              taken,
              `${there.get(noteId)?.photos ?? ""}${brought(noteId).join("")}`,
            ]),
          ).toEqual(notes.map(({ taken, last }) => [taken, last?.photos ?? ""]));

          world.allowBlobs(Blobs.quotaBytes);

          for (const card of cards) yield* on(a, (sync) => Effect.exit(sync.redo(card)));
          yield* settles(alike, true);
          const again = yield* rows(b);

          expect(notes.map(({ id: noteId, taken }) => [taken, again.get(noteId)])).toEqual(
            notes.map(({ taken, last }) => [taken, last]),
          );
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    // Every order of three steps, each on a note of its own. b is online, and a reconnects after the
    // steps named and at the end.
    it.effect.each(starts)(
      "nothing a phone wrote vanishes without a card or a student who saw it: $starts starts, synced $when",
      ({ starts: starter, syncs }) =>
        Effect.gen(function* () {
          const { world, a, b, settles, on, refused, offered } = yield* phones;

          const photo = Effect.fnUntraced(function* (turn: Turn) {
            return {
              a: yield* world.photograph(`a${turn}`),
              b: yield* world.photograph(`b${turn}`),
            };
          });

          const photos = [yield* photo(0), yield* photo(1), yield* photo(2)] as const;

          // A question no change could overtake yet is a plain delete.
          const movesAt = (turn: Turn) =>
            moves.filter(
              ({ does: what }) => what !== "asked delete" || syncs.some((sync) => sync < turn),
            );

          const taken = movesAt(0)
            .filter(({ by }) => by === starter)
            .flatMap((first) =>
              movesAt(1).flatMap((second) =>
                movesAt(2).map((third) => [first, second, third] as const),
              ),
            );

          // A course holds three notes, so the school offers as many as it takes.
          const many = Array.from(
            { length: Math.ceil(taken.length / Planner.limit) },
            (_, index) => `course-${index}`,
          );

          yield* world.server(
            Effect.flatMap(SyncWriter.Service, (writer) =>
              writer.reconcile(
                World.school,
                Planner.Offer,
                [...World.offered, ...many].map((course) => ({
                  id: course,
                  row: { name: course },
                })),
              ),
            ).pipe(Effect.orDie),
          );
          yield* settles(offered(a), World.offered.length + many.length);
          yield* on(a, (sync) =>
            sync.mutate(Planner.choose, { notebook, school: World.school, courses: many }),
          );

          const runs = taken.map((order, index) => ({
            order,
            id: Planner.NoteId.make(`ordered-${index}`),
            course: many[Math.floor(index / Planner.limit)] ?? "",
            /** What a student saw on the note as they took it away. */
            known: new Set<string>(),
            written: new Set<string>(),
          }));

          const args = (run: (typeof runs)[number]) => ({ notebook, id: run.id });

          const rows = (phone: World.Device, only?: string) =>
            phone.sql(
              Effect.gen(function* () {
                const sql = yield* SqlClient.SqlClient;

                const all = yield* decodeRows(
                  yield* sql`
                    select id, data from sync_row_view where tbl = ${Planner.Note.name}
                      and id = coalesce(${only ?? null}, id)
                  `,
                );

                return new Map(all.map(({ id: noteId, data }) => [noteId, data]));
              }).pipe(Effect.orDie),
            );

          const row = (phone: World.Device, noteId: string) =>
            Effect.map(rows(phone, noteId), (all) => all.get(noteId));

          const cards = (phone: World.Device) => Effect.orDie(phone.sql(SyncClient.replaced.run()));

          for (const run of runs) {
            yield* on(a, (sync) =>
              sync.mutate(Planner.add, { ...args(run), course: run.course, title: "one" }),
            );
          }

          const alike = Effect.all([rows(a), rows(b), a.idle, b.idle], { concurrency: 1 }).pipe(
            Effect.map(
              ([here, there, ...idle]) => idle.every(Boolean) && Equal.equals(here, there),
            ),
          );

          yield* settles(alike, true);
          yield* a.faults.setOffline(true);
          /** The notes as each phone showed them before a last reconnected, where a question stands. */
          let asked = { a: yield* rows(a), b: yield* rows(b) };

          /** Runs `act` for the student of `phone`, who saw `shown`, or what the phone holds. */
          const does = Effect.fnUntraced(function* (
            phone: World.Device,
            run: (typeof runs)[number],
            act: Effect.Effect<unknown>,
            shown?: Restore.Stored,
          ) {
            const before = shown ?? (yield* row(phone, run.id));
            yield* act;
            const after = valuesOf(yield* row(phone, run.id));

            for (const value of valuesOf(before)) if (!after.has(value)) run.known.add(value);
          });

          const step = Effect.fnUntraced(function* (run: (typeof runs)[number], turn: Turn) {
            const { by, does: what } = run.order[turn];
            const phone = by === "a" ? a : b;
            const isThere = (yield* row(phone, run.id)) !== undefined;
            const title = `${by}${turn}`;
            const { sealed, ref } = photos[turn][by];

            if (what === "title" && isThere) {
              run.written.add(title);
              yield* does(
                phone,
                run,
                on(phone, (sync) => sync.mutate(Planner.rename, { ...args(run), title })),
              );
            } else if (what === "title" && by === "b") {
              run.written.add(title);
              yield* on(phone, (sync) =>
                sync.mutate(Planner.add, { ...args(run), course: run.course, title }),
              );
            } else if (what === "photo" && isThere) {
              run.written.add(ref.blob);
              yield* on(phone, (sync) =>
                sync.mutate(Planner.attach, { ...args(run), photo: ref }, { blobs: [sealed] }),
              );
            } else if (what === "delete" && isThere) {
              yield* does(
                phone,
                run,
                on(phone, (sync) => sync.mutate(Planner.remove, args(run))),
              );
            } else if (what === "asked delete" && isThere && asked[by].has(run.id)) {
              const seen = asked[by].get(run.id);
              yield* does(
                phone,
                run,
                on(phone, (sync) =>
                  sync.mutate(Planner.remove, args(run), {
                    seen:
                      seen === undefined
                        ? undefined
                        : [{ space: notebook, table: "Note", id: run.id, row: seen }],
                  }),
                ),
                seen,
              );
            }
          });

          const reconnect = Effect.gen(function* () {
            yield* a.faults.setOffline(false);
            yield* settles(alike, true);
          });

          /** What neither the note, a card, a refusal nor a student who saw it accounts for. */
          const vanished = Effect.gen(function* () {
            const there = yield* rows(a);
            const kept = [...(yield* cards(a)), ...(yield* cards(b))];

            const refusals = yield* Effect.orDie(
              decodeRefused([...(yield* refused(a)), ...(yield* refused(b))]),
            );

            return runs.flatMap((run) => {
              const held = new Set([
                ...valuesOf(there.get(run.id)),
                ...run.known,
                ...kept.flatMap((card) =>
                  card.id === run.id ? [...valuesOf(card.row, card.part)] : [],
                ),
                ...refusals.flatMap(({ args: { id: noteId, title, photo, row: whole } }) =>
                  noteId === run.id
                    ? [...valuesOf(whole), ...(title === undefined ? [] : [title]), photo?.blob]
                    : [],
                ),
              ]);

              const lost = [...run.written].filter((value) => !held.has(value));

              return lost.length === 0
                ? []
                : [[run.order.map((each) => `${each.by} ${each.does}`), lost]];
            });
          });

          for (const turn of turns) {
            // b's changes are on the server before a's.
            for (const run of runs) if (run.order[turn].by === "b") yield* step(run, turn);
            // At once, so a command of b goes out as it first ran.
            yield* settles(b.idle, true);

            for (const run of runs) if (run.order[turn].by === "a") yield* step(run, turn);

            if (!syncs.includes(turn)) continue;
            asked = { a: yield* rows(a), b: yield* rows(b) };
            yield* reconnect;
            yield* a.faults.setOffline(true);
          }

          yield* reconnect;
          expect(yield* vanished).toEqual([]);

          // The student then takes back all there is, on one phone and then the other, oldest first.
          for (const phone of [a, b]) {
            for (const card of yield* cards(phone)) {
              const run = runs.find((each) => each.id === card.id);

              if (run === undefined) continue;
              yield* does(
                phone,
                run,
                on(phone, (sync) => sync.restore(card)),
              );
            }

            yield* settles(alike, true);
            expect(yield* vanished).toEqual([]);
          }

          // A photo leaves nothing to decide: it goes back onto the note, whoever brought that back.
          const there = yield* rows(a);

          const left = [...(yield* cards(a)), ...(yield* cards(b))].flatMap((card) => {
            const back = valuesOf(there.get(card.id));

            return [...valuesOf(card.row, card.part)].filter(
              (value) => value !== card.row["title"] && !back.has(value),
            );
          });

          expect(left).toEqual([]);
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

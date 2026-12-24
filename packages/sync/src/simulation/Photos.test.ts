/**
 * What a student sees of a photo when something goes wrong, on real devices and the real server
 * engine. The simulation covers that photos converge.
 */
import { PgliteClient } from "@effect/sql-pglite";
import { describe, expect, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { SyncClient } from "../client/SyncClient.ts";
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

  /** Lets time pass once the server answered, until `done` holds or 40 seconds went by. */
  const until = Effect.fnUntraced(function* (done: Effect.Effect<boolean>) {
    for (let tick = 0; tick < 400; tick++) {
      yield* world.quiet;
      yield* TestClock.adjust("100 millis");

      if (yield* done) return;
    }
  });

  /** Lets both phones work until they have nothing left to do. */
  const work = Effect.gen(function* () {
    // A write waits 100 ms and a poke up to 2 s before their round starts.
    for (let tick = 0; tick < 30; tick++) yield* until(Effect.succeed(true));

    yield* until(Effect.zipWith(a.idle, b.idle, (one, other) => one && other));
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

  const refused = (phone: World.Device) => Effect.orDie(phone.sql(SyncClient.refusals.run()));

  yield* work;
  yield* on(a, (sync) =>
    sync.mutate(Planner.choose, { notebook, school: World.school, courses: ["course-de"] }),
  );
  yield* on(a, (sync) =>
    sync.mutate(Planner.add, { notebook, id, course: "course-de", title: "one" }),
  );
  yield* work;

  return { world, a, b, work, until, on, note, refused };
});

const later = Layer.fresh(TestClock.layer());

describe("Photos", () => {
  layer(pglite)((it) => {
    it.effect(
      "a full quota refuses the photo alone, and a new try goes through once there is room",
      () =>
        Effect.gen(function* () {
          const { world, a, b, work, on, note, refused } = yield* phones;

          const quota = (bytes: number) =>
            world.server(
              Effect.flatMap(SqlClient.SqlClient, (sql) =>
                Effect.orDie(sql`
                insert into blob (hash, account_id, bytes, uploaded_at)
                values ('full', 'lena', ${bytes}, now())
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
          yield* work;

          const [refusal, ...others] = yield* refused(a);

          expect([refusal?.name, refusal?.reason._tag, others.length]).toEqual([
            Planner.attach.name,
            "SyncClient.BlobQuotaFull",
            0,
          ]);
          expect([yield* note(a), yield* note(b)]).toEqual([["two 0"], ["two 0"]]);

          yield* quota(0);

          if (refusal === undefined) return;
          yield* on(a, (sync) => sync.redo(refusal));
          yield* work;

          expect([yield* note(a), yield* note(b), yield* refused(a)]).toEqual([
            ["two 1"],
            ["two 1"],
            [],
          ]);
          expect(yield* on(b, (sync) => sync.file(ref))).toEqual(
            SyncClient.File.Here({ bytes: new TextEncoder().encode("the board") }),
          );
        }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect("a photo shows from its command on, and the other phone says it is coming", () =>
      Effect.gen(function* () {
        const { world, a, b, work, until, on } = yield* phones;
        const bucket = yield* world.server(MemoryBucket.Service);
        yield* a.faults.setOffline(true);
        const { sealed, ref } = yield* world.photograph("worksheet");

        yield* on(a, (sync) =>
          sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
        );
        yield* a.crash;
        expect((yield* on(a, (sync) => sync.file(ref)))._tag).toBe("Here");
        expect((yield* on(b, (sync) => sync.file(ref)))._tag).toBe("Coming");

        yield* a.faults.setOffline(false);
        yield* work;
        expect((yield* on(b, (sync) => sync.file(ref)))._tag).toBe("Here");

        // A photo whose object the bucket lost: b has it no more, and says so.
        yield* b.sql(
          Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.orDie(sql`delete from sync_blob`)),
        );
        bucket.objects.delete(sealed.hash);

        const state = Effect.map(
          on(b, (sync) => sync.file(ref)),
          ({ _tag }) => _tag,
        );

        expect(yield* state).toBe("Coming");
        yield* until(Effect.map(state, (tag) => tag !== "Coming"));
        expect(yield* state).toBe("Missing");
      }).pipe(Effect.scoped, Effect.provide(later)),
    );

    it.effect(
      "a command whose photo no device holds any more is refused, and nothing waits behind it",
      () =>
        Effect.gen(function* () {
          const { world, a, b, work, on, note, refused } = yield* phones;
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
          yield* work;

          expect((yield* refused(a)).map(({ reason }) => reason._tag)).toEqual([
            "SyncClient.BlobLost",
          ]);
          expect([yield* note(a), yield* note(b)]).toEqual([["two 0"], ["two 0"]]);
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

    it.effect(
      "a photo removed by a phone that was offline for a month leaves the bucket next day",
      () =>
        Effect.gen(function* () {
          const { world, a, work, on } = yield* phones;
          const bucket = yield* world.server(MemoryBucket.Service);
          const { sealed, ref } = yield* world.photograph("private");

          yield* on(a, (sync) =>
            sync.mutate(Planner.attach, { notebook, id, photo: ref }, { blobs: [sealed] }),
          );
          yield* work;
          yield* a.faults.setOffline(true);
          yield* on(a, (sync) => sync.mutate(Planner.detach, { notebook, id, blob: ref.blob }));
          const removed = yield* DateTime.now;
          yield* a.faults.setOffline(false);
          yield* work;

          const day = (days: number) =>
            world.server(Blobs.collect(DateTime.add(removed, { days }))).pipe(Effect.orDie);

          yield* day(31);
          expect(bucket.objects.has(ref.blob)).toBe(true);
          expect(yield* day(32)).toEqual(Option.some({ adopted: 0, deleted: 1 }));
          expect(bucket.objects.has(ref.blob)).toBe(false);
        }).pipe(Effect.scoped, Effect.provide(later)),
    );
  });
});

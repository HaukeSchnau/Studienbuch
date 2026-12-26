import { describe, expect, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { ImportTesting } from "../import/ImportTesting.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { DeletionList } from "./DeletionList.ts";
import { DeletionListJob } from "./DeletionListJob.ts";
import { DeletionStore } from "./DeletionStore.ts";
import { DeletionStoreTesting } from "./DeletionStoreTesting.ts";

const start = DateTime.makeUnsafe("2027-02-01T08:00:00Z");
const later = (parts: Parameters<typeof DateTime.add>[1]) => DateTime.add(start, parts);

const entry = DeletionStore.Account.make({
  account: "lena",
  schoolEnded: false,
});

/** Runs a slot of the job at `at`, and answers what stands where afterwards. */
const slot = Effect.fn("DeletionListJobTest.slot")(function* (at: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const { objects } = yield* DeletionStoreTesting.Bucket;
  yield* DeletionListJob.runDue.pipe(ImportTesting.at(at));

  const [here] = yield* sql<{ readonly numbers: number; readonly entries: number }>`
    select count(*)::int as numbers, count(entry)::int as entries from listed_deletion
  `;

  const store = yield* Effect.orDie(Effect.fromOption(yield* DeletionStore.Service));
  const marker = yield* Effect.orDie(store.marker);

  return {
    here,
    out: [...objects.keys()].filter((key) => key.startsWith("entries/")).length,
    marker: Option.getOrNull(
      Option.map(marker, (it) => ({ at: DateTime.formatIso(it.at), names: it.entries.length })),
    ),
    success: DateTime.formatIso(
      DateTime.makeUnsafe((yield* Metric.value(DeletionListJob.lastSuccess)).value * 1000),
    ),
    stray: (yield* Metric.value(DeletionListJob.strayEntries)).value,
  };
});

/** An empty list and database, as before each test's first slot. */
const fresh = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bucket = yield* DeletionStoreTesting.Bucket;
  yield* sql`truncate listed_deletion, deletion_list, job_run`;
  bucket.objects.clear();
  bucket.down = () => false;
  yield* Metric.update(DeletionListJob.lastSuccess, 0);

  return bucket;
});

describe.skipIf(Postgres18.socket === null)("DeletionListJob on PostgreSQL 18", () => {
  layer(
    Layer.merge(
      DatabaseTesting.serving.pipe(Layer.provideMerge(SchoolTesting.database)),
      DeletionStoreTesting.layer,
    ),
  )((it) => {
    it.effect(
      "copies an entry out within a minute, keeps only its number, and deletes both in time",
      () =>
        Effect.gen(function* () {
          yield* fresh;
          const minute = later({ minutes: 1 });

          expect(yield* slot(start)).toEqual({
            here: { numbers: 0, entries: 0 },
            out: 0,
            marker: { at: "2027-02-01T08:00:00.000Z", names: 0 },
            success: "2027-02-01T08:00:00.000Z",
            stray: 0,
          });

          yield* DeletionList.note(entry, start);
          const copied = yield* slot(minute);
          // Nothing waits and the hour isn't over, so the marker stays as it is.
          const quiet = yield* slot(later({ minutes: 59 }));
          const hourly = yield* slot(later({ minutes: 60 }));

          expect(copied).toEqual({
            here: { numbers: 1, entries: 0 },
            out: 1,
            marker: { at: "2027-02-01T08:01:00.000Z", names: 1 },
            success: "2027-02-01T08:01:00.000Z",
            stray: 0,
          });
          expect(quiet).toEqual(copied);
          expect(hourly.marker).toEqual({ at: "2027-02-01T09:00:00.000Z", names: 1 });

          const days = Effect.fnUntraced(function* (count: number, minutes: number) {
            const { here, out, marker, stray } = yield* slot(later({ days: count, minutes }));

            return [here?.numbers, out, marker?.names, stray];
          });

          expect([
            yield* days(32, -1),
            yield* days(32, 60),
            yield* days(34, -1),
            yield* days(34, 60),
          ]).toEqual([
            [1, 1, 1, 0],
            [1, 0, 0, 0],
            [1, 0, 0, 0],
            [0, 0, 0, 0],
          ]);
        }),
    );

    it.effect(
      "while the store fails, entries wait and the success stays old, and then all goes out",
      () =>
        Effect.gen(function* () {
          const bucket = yield* fresh;
          yield* slot(start);
          yield* DeletionList.note(entry, start);
          bucket.down = (key) => key.startsWith("entries/");
          yield* DeletionListJob.runDue.pipe(ImportTesting.at(later({ minutes: 1 })));
          bucket.down = () => false;
          bucket.down = (key, call) => key === "marker" && call === "write";
          // The entry goes out, and the marker that names it doesn't.
          yield* DeletionListJob.runDue.pipe(ImportTesting.at(later({ minutes: 2 })));
          bucket.down = () => false;
          const before = (yield* Metric.value(DeletionListJob.lastSuccess)).value;
          const { marker, success, out } = yield* slot(later({ minutes: 3 }));

          expect({ before: before * 1000, marker, success, out }).toEqual({
            before: DateTime.toEpochMillis(start),
            marker: { at: "2027-02-01T08:03:00.000Z", names: 1 },
            success: "2027-02-01T08:03:00.000Z",
            out: 1,
          });
        }),
    );

    it.effect(
      "after weeks off, what is overdue goes first, and an entry past its time never gets out",
      () =>
        Effect.gen(function* () {
          yield* fresh;
          yield* DeletionList.note(entry, start);
          yield* slot(start);
          yield* DeletionList.note(
            DeletionStore.Address.make({ account: "tom" }),
            later({ minutes: 1 }),
          );

          expect(yield* slot(later({ days: 50 }))).toMatchObject({
            here: { numbers: 0, entries: 0 },
            out: 0,
            marker: { names: 0 },
            stray: 0,
          });
        }),
    );

    // `serve` may start on an old copy of the data files before `prepare` does, which only the list shows.
    it.effect("leaves a marker alone that is ahead of the database, until the repeat is due", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* fresh;
        const ahead = yield* slot(start);
        yield* sql`update deletion_list set marked_at = marked_at - interval '1 day'`;
        const kept = yield* slot(later({ hours: 1 }));
        yield* sql`update deletion_list set repeat_due = true`;
        const due = yield* slot(later({ hours: 2 }));

        expect([kept.marker, kept.success]).toEqual([ahead.marker, ahead.success]);
        expect(due.marker?.at).toBe("2027-02-01T10:00:00.000Z");
      }),
    );

    it.effect("a deletion every half hour doesn't put off the hour's look", () =>
      Effect.gen(function* () {
        const { objects } = yield* fresh;
        yield* DeletionList.note(entry, start);
        yield* slot(start);
        const first = [...objects.keys()].find((key) => key.startsWith("entries/")) ?? "";
        const over = later({ days: 32 });
        yield* slot(DateTime.subtract(over, { hours: 1 }));

        for (const minutes of [-30, 0, 30, 60]) {
          const at = DateTime.add(over, { minutes });
          yield* DeletionList.note(entry, at);
          yield* slot(at);
        }

        expect(objects.has(first)).toBe(false);
      }),
    );

    it.effect("counts what only one side has, and deletes nothing for it", () =>
      Effect.gen(function* () {
        const { objects } = yield* fresh;
        const sql = yield* SqlClient.SqlClient;
        yield* SchoolTesting.account("lena");
        yield* DeletionList.note(DeletionStore.Address.make({ account: "tom" }), start);
        yield* slot(start);
        const gone = [...objects.keys()].find((key) => key.startsWith("entries/"));
        const store = yield* Effect.orDie(Effect.fromOption(yield* DeletionStore.Service));
        objects.delete(gone ?? "");
        yield* Effect.orDie(
          store.put("6f9619ff-8b86-4d01-b42d-00cf4fc964ff", { at: start, entry }),
        );
        objects.set("entries/a-stranger", new Uint8Array(3));
        // What the storage setup of fleet may leave there.
        objects.set("eu-setup-check/1", new Uint8Array(3));

        expect((yield* slot(later({ hours: 1 }))).stray).toBe(3);
        expect(yield* sql`select 1 from auth_user where id = 'lena'`).toHaveLength(1);
      }),
    );

    it.effect(
      "without a list, entries wait in the database as long as they would live outside it",
      () =>
        Effect.gen(function* () {
          yield* fresh;
          const sql = yield* SqlClient.SqlClient;
          yield* DeletionList.note(entry, start);

          const waiting = (at: DateTime.Utc) =>
            Effect.andThen(
              DeletionListJob.runDue.pipe(
                Effect.provideService(DeletionStore.Service, Option.none()),
                ImportTesting.at(at),
              ),
              sql`select entry is not null as waits from listed_deletion`,
            );

          expect([
            yield* waiting(later({ days: 31 })),
            yield* waiting(later({ days: 32 })),
            yield* waiting(later({ days: 34 })),
          ]).toEqual([[{ waits: true }], [{ waits: false }], []]);
        }),
    );
  });
});

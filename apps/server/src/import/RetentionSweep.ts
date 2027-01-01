/**
 * The daily sweep (D113): at `hour` in each school's time zone, the lessons `Retention` lets expire
 * go, also from the import's checkpoint, and so do raw reads older than `SourceStore.keptDays`,
 * whether the import runs, is paused, has failed for days or was never set up. A publish removes
 * the same lessons when it runs; the sweep keeps the notice's promise when none does.
 */
import { CivilTime, School, Studienbuch, Timetable } from "@stu/core";
import { SyncServer } from "@stu/sync/server";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { InstructedDeletion } from "../account/InstructedDeletion.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { SchoolExit } from "../school/SchoolExit.ts";
import { Schools } from "../school/Schools.ts";
import { ImportJob } from "./ImportJob.ts";
import { ImportRun } from "./ImportRun.ts";
import { Retention } from "./Retention.ts";
import { SourceStore } from "./source/SourceStore.ts";

export * as RetentionSweep from "./RetentionSweep.ts";

/** The school's hour of the sweep, before its nightly import (`School.dailyDue`). */
export const hour = 3;

/** Whether the school is due at `now`: past `hour`, on a date of its own it wasn't swept on. */
export const due = (
  school: Option.Option<School.Row>,
  now: DateTime.Utc,
  sweptOn: Option.Option<CivilTime.PlainDate>,
) => School.dailyDue(Option.getOrUndefined(school), DateTime.toEpochMillis(now), hour, sweptOn);

/**
 * Removes the school's lessons expired on `today`, its date, drops them from its import's
 * checkpoint with the Kurswahlen of terms that ended, and prunes its raw reads as of `now`.
 * `readsExams` is its profile's.
 */
export const sweep = Effect.fn("RetentionSweep.sweep")(function* (
  school: School.Id,
  today: CivilTime.PlainDate,
  now: DateTime.Utc,
  readsExams: boolean,
) {
  yield* ImportRun.trimKurswahl(school, CivilTime.format(today));

  return {
    lessons: yield* Schools.removeLessons(school, Retention.expired(today)),
    checkpoint: yield* ImportRun.trimCheckpoint(
      school,
      CivilTime.format(Timetable.oldestKept(today)),
    ),
    versions: yield* SourceStore.prune(school, now, readsExams),
  };
});

/** A sweep's counts, or the tag of what failed, as `retention_sweep` holds them. */
interface Outcome {
  readonly lessons: number | null;
  readonly checkpoint: number | null;
  readonly versions: number | null;
  readonly failure: string | null;
}

const record = Effect.fn("RetentionSweep.record")(function* (
  school: School.Id,
  today: CivilTime.PlainDate,
  now: DateTime.Utc,
  outcome: Outcome,
) {
  const sql = yield* SqlClient.SqlClient;
  const { lessons, checkpoint, versions, failure } = outcome;
  const on = CivilTime.format(today);
  const at = DateTime.toDateUtc(now);

  // A sweep that waited for a school's exit to delete the school records nothing that names it.
  yield* sql`
    insert into retention_sweep
      (school_id, swept_on, swept_at, lessons, checkpoint, versions, failure)
    select ${school}, ${on}::date, ${at}, ${lessons}, ${checkpoint}, ${versions}, ${failure}
    where not exists (
      select 1 from school_exit where school_id = ${school} and deleting_since is not null
    )
    on conflict (school_id) do update set swept_on = excluded.swept_on,
      swept_at = excluded.swept_at, lessons = excluded.lessons, checkpoint = excluded.checkpoint,
      versions = excluded.versions, failure = excluded.failure
  `;
});

const decodeDate = Schema.decodeUnknownOption(CivilTime.PlainDate);

/** Whether the import still reads the school's exams. Of a school without one, the store holds none. */
const readsExams = (school: School.Id) => {
  const { profile } = ImportJob.school;

  return school !== profile.id || profile.readsExams;
};

/**
 * Sweeps each school that is due by the clock: every School space, and every school an import ran
 * for, also a dark one without a space. A school whose sweep fails leaves the others to theirs, and
 * the next slot tries again.
 */
export const sweepDue = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;

  const schools = yield* sql<{ readonly id: string; readonly sweptOn: string | null }>`
    select s.id, r.swept_on::text as "sweptOn"
    from (
      select id from space where kind = ${School.Space.name}
      union select school_id from import_school
    ) s
    left join retention_sweep r on r.school_id = s.id and r.failure is null
    order by s.id
  `.pipe(Effect.orDie);

  for (const { id, sweptOn } of schools) {
    const school = School.Id.make(id);
    const last = decodeDate(sweptOn);

    yield* Effect.gen(function* () {
      const row = yield* Schools.row(school);

      if (!due(row, now, last)) return;

      const today = School.today(Option.getOrUndefined(row), DateTime.toEpochMillis(now));

      const outcome = yield* sweep(school, today, now, readsExams(school)).pipe(
        Effect.map((counts): Outcome => ({ ...counts, failure: null })),
        Effect.catchCause((cause) =>
          Effect.succeed<Outcome>({
            lessons: null,
            checkpoint: null,
            versions: null,
            failure: Jobs.failureTag(cause),
          }),
        ),
      );

      yield* record(school, today, now, outcome);

      yield* (
        outcome.failure === null
          ? Effect.logInfo("Swept a school's past lessons and raw reads")
          : Effect.logWarning("A school's retention sweep failed, and the next slot tries again")
      ).pipe(Effect.annotateLogs({ school, ...outcome }));
    }).pipe(
      // Unrecorded, so the next slot sweeps again.
      Effect.catchCause((cause) =>
        Effect.logWarning("A school's retention sweep wasn't recorded").pipe(
          Effect.annotateLogs({ school, failure: Jobs.failureTag(cause) }),
        ),
      ),
    );
  }
});

/**
 * Deletes the records past their retention that no school's sweep above finds, by `forget`. Each
 * slot asks, so a server that was down misses none.
 */
const forgetting = <A, E, R>(
  records: string,
  forget: (now: DateTime.Utc) => Effect.Effect<A, E, R>,
) =>
  Effect.flatMap(DateTime.now, forget).pipe(
    Effect.asVoid,
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "A sweep of records past their retention failed, and the next slot tries again",
      ).pipe(Effect.annotateLogs({ records, failure: Jobs.failureTag(cause) })),
    ),
  );

/** The hourly slot that runs `sweepDue`, everywhere jobs run, with or without an import. */
export const layer = ClusterCron.make({
  name: "retention",
  cron: Cron.parseUnsafe("0 * * * *", "UTC"),
  // One executor for every slot, so a slot replayed after a restart never overlaps a fresh one.
  calculateNextRunFromPrevious: true,
  execute: sweepDue.pipe(
    Effect.andThen(forgetting("school exits", SchoolExit.forgetRecords)),
    Effect.andThen(forgetting("instructed deletions", InstructedDeletion.forget)),
    Effect.andThen(forgetting("session hashes", Deletion.forgetSessions)),
    Effect.andThen(forgetting("kept key renewals", KeyStore.forgetKept)),
    Effect.andThen(Jobs.recordRun("retention")),
  ),
}).pipe(Layer.provide(SyncServer.writers(Studienbuch.schema)));

/**
 * The sync tables' daily compaction (`Compaction` in the engine): the first hourly slot from `hour`
 * UTC on runs it, once per UTC date, so a restart across the hour moves that day's run but never
 * drops or doubles it. Each part fails alone, `sync_compaction` keeps the date's counts or what
 * failed, and the next date tries again.
 */
import { Compaction } from "@stu/sync/server";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";

export * as CompactionJob from "./CompactionJob.ts";

/** The hour, UTC, from which a date's run is due: night in Germany. */
export const hour = 1;

/** Whether the job is due at `now`: past `hour`, on a UTC date it hasn't run on. */
export const due = (now: DateTime.Utc, ranOn: Option.Option<string>) =>
  DateTime.getPartUtc(now, "hour") >= hour &&
  !Option.contains(ranOn, DateTime.formatIsoDateUtc(now));

/** Runs the compaction when it's due, and records the date's counts or what failed. */
export const runDue = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;

  const [last] = yield* sql<{ readonly ranOn: string | null }>`
    select max(ran_on)::text as "ranOn" from sync_compaction
  `;

  if (!due(now, Option.fromNullishOr(last?.ranOn))) return;

  const forgotten = yield* Effect.exit(Compaction.forget(now));
  const purged = yield* Effect.exit(Compaction.purge(now));

  const outcome = {
    commands: Exit.isSuccess(forgotten) ? forgotten.value.commands : null,
    clients: Exit.isSuccess(forgotten) ? forgotten.value.clients : null,
    tombstones: Exit.isSuccess(purged) ? purged.value : null,
    failure: Exit.isFailure(forgotten)
      ? Jobs.failureTag(forgotten.cause)
      : Exit.isFailure(purged)
        ? Jobs.failureTag(purged.cause)
        : null,
  };

  yield* sql`
    insert into sync_compaction (ran_on, ran_at, commands, clients, tombstones, failure)
    values (
      ${DateTime.formatIsoDateUtc(now)}::date, ${DateTime.toDateUtc(now)}, ${outcome.commands},
      ${outcome.clients}, ${outcome.tombstones}, ${outcome.failure}
    )
  `;

  yield* (
    outcome.failure === null
      ? Effect.logInfo("Compacted the sync tables")
      : Effect.logWarning(
          "A part of the sync tables' compaction failed, and the next date tries again",
        )
  ).pipe(Effect.annotateLogs(outcome));
}).pipe(
  // Unrecorded, so the next slot runs it again.
  Effect.catchCause((cause) =>
    Effect.logWarning("The sync tables' compaction wasn't recorded").pipe(
      Effect.annotateLogs({ failure: Jobs.failureTag(cause) }),
    ),
  ),
);

/** The hourly slot that runs `runDue`, everywhere jobs run. */
export const layer = ClusterCron.make({
  name: "compaction",
  cron: Cron.parseUnsafe("0 * * * *", "UTC"),
  // One executor for every slot, so a slot replayed after a restart never overlaps a fresh one.
  calculateNextRunFromPrevious: true,
  execute: runDue.pipe(Effect.andThen(Jobs.recordRun("compaction"))),
}).pipe(Layer.provide(Deletion.accounts));

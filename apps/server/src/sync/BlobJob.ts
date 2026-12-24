/**
 * The daily cleanup of the photos no entry names any more (`Blobs.collect`): the first hourly slot of
 * a UTC date runs it, and a failed run stays due, so the next slot tries again. `job_run` and the
 * gauge below hold when it last succeeded, not when it last ran: legal's 35 days end with a photo
 * three days after the job stops, so an alert goes off after 36 hours without a success.
 */
import { Blobs } from "@stu/sync/server";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";

export * as BlobJob from "./BlobJob.ts";

/** Seconds since 1970 of the last run that succeeded. A server without a bucket exports none. */
export const lastSuccess = Metric.gauge("studienbuch_blob_gc_last_success_timestamp_seconds", {
  description: "When the cleanup of unreferenced photos last succeeded.",
});

const report = (at: DateTime.Utc) =>
  Metric.update(lastSuccess, Math.floor(DateTime.toEpochMillis(at) / 1000));

/** Whether the job is due at `now`: it hasn't succeeded on this UTC date. */
export const due = (now: DateTime.Utc, succeeded: Option.Option<DateTime.Utc>) =>
  !Option.exists(
    succeeded,
    (at) => DateTime.formatIsoDateUtc(at) === DateTime.formatIsoDateUtc(now),
  );

const succeeded = Effect.map(Jobs.lastRuns, (runs) => Option.fromUndefinedOr(runs.get("blobs")));

/** Runs the cleanup when it's due. */
export const runDue = Effect.gen(function* () {
  const now = yield* DateTime.now;

  if (!due(now, yield* succeeded)) return;
  const collected = yield* Blobs.collect(now);

  if (Option.isNone(collected)) return;
  yield* Jobs.recordRun("blobs");
  yield* report(now);
  yield* Effect.logInfo("Cleaned up the photos").pipe(Effect.annotateLogs({ ...collected.value }));
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logWarning("The cleanup of photos failed, and the next slot tries again").pipe(
      Effect.annotateLogs({ failure: Jobs.failureTag(cause) }),
    ),
  ),
);

/** Exports the last success again after a restart, before the first slot. */
const restated = Layer.effectDiscard(
  Effect.flatMap(succeeded, Option.match({ onNone: () => Effect.void, onSome: report })).pipe(
    Effect.ignore,
  ),
);

/** The hourly slot that runs `runDue`, everywhere jobs run. */
const slots = ClusterCron.make({
  name: "blobs",
  cron: Cron.parseUnsafe("30 * * * *", "UTC"),
  // One executor for every slot, so a slot replayed after a restart never overlaps a fresh one.
  calculateNextRunFromPrevious: true,
  execute: runDue,
}).pipe(Layer.provide(S3Bucket.layer));

export const layer = Layer.merge(slots, restated);

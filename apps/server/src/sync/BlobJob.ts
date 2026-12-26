/**
 * The daily cleanup of the photos no entry names any more (`Blobs.collect`): the first hourly slot of
 * a UTC date runs it, and a failed run stays due, so the next slot tries again. `job_run` and the
 * gauge below hold when it last succeeded, not when it last ran, and before that when photos were
 * switched on. The 35 days leave two to spare, so an alert goes off after 36 hours without a success.
 */
import { Blobs, Ports } from "@stu/sync/server";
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

/**
 * Seconds since 1970 of the last run that succeeded. A server without a bucket exports none. The unit
 * keeps VictoriaMetrics from adding `_ratio` to the name, which the alert in fleet reads.
 */
export const lastSuccess = Metric.gauge("studienbuch_blob_gc_last_success_timestamp_seconds", {
  description: "When the cleanup of unreferenced photos last succeeded.",
  attributes: { unit: "s" },
});

const report = (at: DateTime.Utc) =>
  Metric.update(lastSuccess, Math.floor(DateTime.toEpochMillis(at) / 1000));

/**
 * Exports the last success, as after a restart, and answers it. The first time a server has a bucket,
 * that is now: photos were switched on, and there is nothing to clean up yet. While the database
 * won't record that, the time shown first stays, so the alert still goes off.
 */
export const restate = Effect.gen(function* () {
  if (Option.isNone(yield* Ports.BlobStore)) return Option.none();
  let last = (yield* Jobs.lastRuns).get("blobs");

  if (last === undefined) {
    const shown = (yield* Metric.value(lastSuccess)).value;
    last = shown > 0 ? DateTime.makeUnsafe(shown * 1000) : yield* DateTime.now;
    yield* Jobs.recordRun("blobs", last);
  }

  yield* report(last);

  return Option.some(last);
});

/** Runs the cleanup unless it succeeded on this UTC date. */
export const runDue = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const last = yield* restate;

  if (Option.isNone(last)) return;

  if (DateTime.formatIsoDateUtc(last.value) === DateTime.formatIsoDateUtc(now)) return;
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

/** The hourly slot that runs `runDue`, everywhere jobs run. */
const slots = ClusterCron.make({
  name: "blobs",
  cron: Cron.parseUnsafe("30 * * * *", "UTC"),
  // One executor for every slot, so a slot replayed after a restart never overlaps a fresh one.
  calculateNextRunFromPrevious: true,
  execute: runDue,
});

/** The first slot restates again, so a database that is down at the start stops nothing. */
export const layer = Layer.merge(slots, Layer.effectDiscard(Effect.ignore(restate))).pipe(
  Layer.provide(S3Bucket.layer),
);

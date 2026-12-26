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
import * as Option from "effect/Option";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { LastSuccess } from "../infra/jobs/LastSuccess.ts";

export * as BlobJob from "./BlobJob.ts";

const success = LastSuccess.make(
  "blobs",
  // fleet's alert reads this name.
  "studienbuch_blob_gc_last_success_timestamp_seconds",
  "When the cleanup of unreferenced photos last succeeded.",
);

/** A server without a bucket exports none. */
export const lastSuccess = success.gauge;

/** Exports the last success and answers it, the first time a server has a bucket that is now. */
export const restate = Effect.gen(function* () {
  return Option.isNone(yield* Ports.BlobStore)
    ? Option.none()
    : Option.some(yield* success.restate);
});

/** Runs the cleanup unless it succeeded on this UTC date. */
export const runDue = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const last = yield* restate;

  if (Option.isNone(last)) return;

  if (DateTime.formatIsoDateUtc(last.value) === DateTime.formatIsoDateUtc(now)) return;
  const collected = yield* Blobs.collect(now);

  if (Option.isNone(collected)) return;
  yield* success.succeeded(now);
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

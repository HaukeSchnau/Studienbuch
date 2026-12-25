/**
 * Keeps the list of deletions outside the database (`DeletionList`). Every minute it copies out what
 * waits, and every hour it compares the list with the database, deletes the entries whose time is
 * over and renews the marker. A failed run stays due. Two alerts in fleet read the gauges: one goes
 * off after two hours without a success, the other on an entry that one side has and the other lacks.
 */
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { LastSuccess } from "../infra/jobs/LastSuccess.ts";
import { DeletionList } from "./DeletionList.ts";
import { DeletionStore } from "./DeletionStore.ts";

export * as DeletionListJob from "./DeletionListJob.ts";

const success = LastSuccess.make(
  "deletions",
  "studienbuch_deletion_list_last_success_timestamp_seconds",
  "When the list of deletions was last written.",
);

/** A server without a list exports none, as the next one. */
export const lastSuccess = success.gauge;

/**
 * Entries that lie in the list and that the database doesn't know, or the other way round. Somebody
 * else wrote or deleted there, or the database was restored and the repeat still waits.
 */
export const strayEntries = Metric.gauge("studienbuch_deletion_list_stray_entries", {
  description: "Entries that only the list or only the database has.",
  // An annotation, which adds nothing to the name in VictoriaMetrics.
  attributes: { unit: "{entry}" },
});

/** Runs what is due: the hour's comparison, and the copy with the marker, at once for a new entry. */
export const runDue = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const store = yield* DeletionStore.Service;

  if (Option.isNone(store)) return yield* DeletionList.forget(now);
  const last = yield* success.restate;
  const { markedAt, comparedAt } = yield* DeletionList.standing;
  const anHourAgo = DateTime.subtract(now, { hours: 1 });

  // Its own time, since every new entry renews the marker too and would put the comparison off.
  const hourly = !Option.exists(comparedAt, (at) => DateTime.isGreaterThan(at, anHourAgo));

  // A marker's time later than the last success means that writing it failed.
  const marked = Option.exists(markedAt, (at) => DateTime.isLessThanOrEqualTo(at, last));

  if (!hourly && marked && !(yield* DeletionList.waits)) return;

  if (hourly) {
    const { unknown, missing } = yield* DeletionList.tidy(store.value, now);
    yield* Metric.update(strayEntries, unknown + missing);

    if (unknown + missing > 0) {
      yield* Effect.logError("The list of deletions and the database don't agree").pipe(
        Effect.annotateLogs({ unknown, missing }),
      );
    }
  }

  yield* success.succeeded(yield* DeletionList.write(store.value, now));
}).pipe(
  Effect.catchTags({
    "DeletionList.Ahead": () =>
      Effect.logError(
        "The list of deletions is ahead of this database, so an older copy of it came back. Stop the server and deploy: docs/operations/restore.md",
      ),
  }),
  Effect.catchCause((cause) =>
    Effect.logWarning("The list of deletions wasn't written, and the next slot tries again").pipe(
      Effect.annotateLogs({ failure: Jobs.failureTag(cause) }),
    ),
  ),
);

/**
 * The slot of every minute that runs `runDue`. It starts from now and not from the last run, or after
 * weeks off it would walk through every minute of them first. A slot that comes while another still
 * writes leaves its work to the next one, so that no older marker replaces a newer one.
 */
export const layer = Layer.unwrap(
  Effect.map(Semaphore.make(1), (writing) =>
    ClusterCron.make({
      name: "deletions",
      cron: Cron.parseUnsafe("* * * * *"),
      execute: writing.withPermitsIfAvailable(1)(runDue),
    }),
  ),
).pipe(Layer.provide(DeletionStore.layer));

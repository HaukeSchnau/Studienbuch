import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

export * as JobsTesting from "./JobsTesting.ts";

/**
 * Waits until the jobs have finished all their work and only the run due at `slot`, a time since
 * 1970, is queued. The clock stands still meanwhile: the pool's timeouts run on it, so turning it
 * would fail a slow job's queries.
 */
const queued = Effect.fnUntraced(function* (slot: Duration.Input) {
  const sql = yield* SqlClient.SqlClient;
  const due = Duration.toMillis(slot);

  yield* sql<{ readonly due: number | null }>`
    select deliver_at::float8 as due from cluster_messages where not processed
  `.pipe(Effect.repeat({ until: (runs) => runs.length === 1 && runs[0]?.due === due }));
});

/** Sets the test clock to `slot`, a time since 1970, once the run due then is all that is queued. */
export const start = Effect.fnUntraced(function* (slot: Duration.Input) {
  yield* queued(slot);
  yield* TestClock.setTime(Duration.toMillis(slot));
});

/** Runs the job's `slot` to its end, which is when the run at `next` is queued. */
export const run = Effect.fnUntraced(function* (slot: Duration.Input, next: Duration.Input) {
  yield* start(slot);
  yield* queued(next);
});

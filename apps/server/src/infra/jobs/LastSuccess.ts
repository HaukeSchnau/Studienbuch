/**
 * When a job last succeeded, as a gauge for an alert, which `job_run` keeps across restarts. The alert
 * goes off on its age, so a job that fails, hangs or never runs all look alike.
 */
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import { Jobs } from "./Jobs.ts";

export * as LastSuccess from "./LastSuccess.ts";

/** The gauge `name` for `job`, in seconds since 1970, and the calls that keep it. */
export const make = (job: Jobs.Name, name: string, description: string) => {
  // The unit keeps VictoriaMetrics from adding `_ratio` to the name.
  const gauge = Metric.gauge(name, { description, attributes: { unit: "s" } });

  const report = (at: DateTime.Utc) =>
    Metric.update(gauge, Math.floor(DateTime.toEpochMillis(at) / 1000));

  return {
    gauge,
    /** Notes a success at `at`. */
    succeeded: (at: DateTime.Utc) => Effect.andThen(Jobs.recordRun(job, at), report(at)),
    /**
     * Exports the last success, as after a restart, and answers it. The first time, that is now,
     * since nothing was due yet. While the database won't record that, the time shown first stays,
     * so the alert still goes off.
     */
    restate: Effect.gen(function* () {
      let last = (yield* Jobs.lastRuns).get(job);

      if (last === undefined) {
        const shown = (yield* Metric.value(gauge)).value;
        last = shown > 0 ? DateTime.makeUnsafe(shown * 1000) : yield* DateTime.now;
        yield* Jobs.recordRun(job, last);
      }

      yield* report(last);

      return last;
    }),
  };
};

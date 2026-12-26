import * as Cause from "effect/Cause";
import * as ClusterCron from "effect/cluster/ClusterCron";
import type * as Sharding from "effect/cluster/Sharding";
import * as SingleRunner from "effect/cluster/SingleRunner";
import * as Config from "effect/Config";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Database } from "../database/Database.ts";
import { Schema as Tables } from "../database/Schema.ts";

/** Every job the server knows. */
export const Name = Schema.Literals([
  "heartbeat",
  "import",
  "retention",
  "expiry",
  "compaction",
  "inactive-accounts",
  "admissions",
  "blobs",
  "deletions",
]);

export type Name = typeof Name.Type;

/**
 * The jobs this process runs: `STUDIENBUCH_JOBS` as a comma list or `none`, every job when unset.
 * Setting it on a second service isn't enough to split the jobs (`layer`).
 */
export const enabled = Config.Literal("none", "STUDIENBUCH_JOBS").pipe(
  Config.map((): ReadonlyArray<Name> => []),
  Config.orElse(() => Config.Array(Name, "STUDIENBUCH_JOBS")),
  Config.withDefault(Name.literals),
);

const decodeTagged = Schema.decodeUnknownOption(Schema.Struct({ _tag: Schema.String }));

/**
 * What failed, such as `SqlError`, or `Defect` for a failure without a tag: what a job's log and
 * status row keep of a failure, since logs carry no messages that could hold data.
 */
export const failureTag = (cause: Cause.Cause<unknown>) =>
  cause.pipe(
    Cause.squash,
    decodeTagged,
    Option.match({
      onNone: () => "Defect",
      onSome: ({ _tag }) => _tag,
    }),
  );

/**
 * Notes that `name` ran now, for readiness. A failure is only logged, because Effect starts a failed
 * run's slot again, and the job's work is already done.
 */
export const recordRun = Effect.fn("Jobs.recordRun")(function* (name: Name, at?: DateTime.Utc) {
  const db = yield* Database.Drizzle;
  const lastRunAt = DateTime.toDateUtc(at ?? (yield* DateTime.now));

  yield* db
    .insert(Tables.jobRun)
    .values({ name, lastRunAt })
    .onConflictDoUpdate({ target: Tables.jobRun.name, set: { lastRunAt } })
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning("A job's run was not recorded").pipe(
          Effect.annotateLogs({ job: name, failure: failureTag(Cause.fail(error)) }),
        ),
      ),
    );
});

/** When each job last ran, from any process. */
export const lastRuns = Effect.gen(function* () {
  const db = yield* Database.Drizzle;
  const rows = yield* db.select().from(Tables.jobRun);

  return new Map(rows.map((row) => [row.name, DateTime.fromDateUnsafe(row.lastRunAt)]));
});

// Proves the cluster modules on the real host before sync and import jobs depend on them.
const heartbeat = ClusterCron.make({
  name: "heartbeat",
  cron: Cron.parseUnsafe("* * * * *"),
  execute: recordRun("heartbeat"),
});

/**
 * The jobs of the server's domain directories by name, each a layer of crons. infra can't import
 * them, so `main.ts` hands them over.
 */
export type Domain<E, R> = {
  readonly [N in Exclude<Name, "heartbeat">]: Layer.Layer<never, E, Sharding.Sharding | R>;
};

/**
 * Runs the enabled jobs through `ClusterCron` on a single-node cluster, whose runs wait in Postgres.
 * Its shard locks are in memory, because with locks in Postgres a stalled database makes Effect
 * interrupt every run and start it again. So only one process per database may run jobs: a second
 * one would run every slot too (ADR 0011). Effect creates and migrates its `cluster_*` tables itself.
 */
export const layer = <E, R>(domain: Domain<E, R>) =>
  Layer.unwrap(
    Effect.map(enabled, (names) => {
      const jobs = { heartbeat, ...domain };
      const [first, ...rest] = names.map((name) => jobs[name]);

      return first === undefined
        ? Layer.empty
        : Layer.mergeAll(first, ...rest).pipe(
            Layer.provide(SingleRunner.layer({ runnerStorage: "memory" })),
          );
    }),
  );

export * as Jobs from "./Jobs.ts";

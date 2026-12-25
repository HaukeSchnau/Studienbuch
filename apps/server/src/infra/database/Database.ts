import * as PgClient from "@effect/sql-pg/PgClient";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Pool } from "pg";

/**
 * Drizzle's query builder on Effect's `PgClient`. Both share one pool, and a query inside
 * `sql.withTransaction` joins that transaction (ADR 0012).
 */
export class Drizzle extends Context.Service<Drizzle, PgDrizzle.EffectPgDatabase>()(
  "@stu/server/infra/database/Database/Drizzle",
) {}

// The pools of `prepare` and of an operator's console, beside `serve`'s own.
const command = 2;

/** Better Auth's share of `total`: 8 of beta's 40, and 2 of a preview's 11, which can spare no more. */
const authOf = (total: number) => Math.max(2, Math.floor(total / 5));

// `serve`'s pool holds two connections for good, the `LISTEN`s of sync's pokes and of ended sessions
// (Sessions.ts), so queries need a third.
const minimum = 2 * command + authOf(0) + 3;

/**
 * How many connections each process opens at most, out of `DATABASE_CONNECTIONS`: what the host
 * lets the database's role hold, 40 unless the deploy says otherwise. `serve` takes what `prepare`,
 * a console and Better Auth leave, so the role never refuses one of them.
 */
export const connections = Config.schema(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(minimum)),
  "DATABASE_CONNECTIONS",
).pipe(
  Config.withDefault(40),
  Config.map((total) => {
    const auth = authOf(total);

    return { serve: total - 2 * command - auth, auth, command };
  }),
);

/**
 * Postgres writes a date or a timestamp as text in the session's `DateStyle`, which the database or
 * its role may set. Every pool pins it, so `day::text` reads `2026-11-28` and node-postgres parses
 * Better Auth's timestamps. The value has no space, because `options` splits on spaces.
 */
export const startupOptions = "-c datestyle=ISO,YMD";

/**
 * How long a `serve` or Better Auth session waits, in ms, so a held lock ends in a `Retry` of the
 * push, or in `Busy.TryAgain` for a call, instead of no answer. A transaction that needs longer raises them (`waitLonger`). The
 * command pool has none: an operator watches its runs.
 */
export const limits = {
  /** A push holds its locks for about 1 s at most in a school-sized stress case. */
  lock: 5_000,
  /** Counts a lock wait too, so it stays above `lock`. The longest statement takes about 2 s. */
  statement: 15_000,
  /** Frees the locks of a transaction whose fiber stopped between statements. */
  idleInTransaction: 15_000,
  /** Twice `lock`, so a pool full of lock waiters drains before a checkout gives up. */
  serveCheckout: 10_000,
  /**
   * Card sign-in makes two Better Auth calls inside a `serve` transaction
   * (`CardLogins.signingIn`), so two of these fit in `idleInTransaction`.
   */
  authCheckout: 5_000,
};

/**
 * Raises the limits for the rest of the caller's transaction, which waits longer than a push may:
 * for a publish, which holds its school's lock and rows for about 20 s at school size, or for
 * Better Auth's calls on its own pool.
 */
export const waitLonger = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql`
    select set_config('lock_timeout', '1min', true), set_config('statement_timeout', '2min', true),
      set_config('idle_in_transaction_session_timeout', '1min', true)
  `,
);

const pool = (process: "serve" | "command") => ({
  url: Config.Redacted("DATABASE_URL"),
  maxConnections: Config.map(connections, (pools) => pools[process]),
  startupOptions: Config.succeed(startupOptions),
});

const withDrizzle = <E, R>(client: Layer.Layer<PgClient.PgClient | SqlClient.SqlClient, E, R>) =>
  Layer.effect(Drizzle)(PgDrizzle.makeWithDefaults()).pipe(Layer.provideMerge(client));

/**
 * Postgres from `DATABASE_URL`: `SqlClient`, `PgClient` and `Drizzle`, for `serve`. The URL must
 * reach a session, not a transaction pooler, because advisory locks and `LISTEN` need one.
 */
export const layer = withDrizzle(
  PgClient.layerConfig({
    ...pool("serve"),
    startupParameters: Config.succeed({
      lock_timeout: `${limits.lock}`,
      statement_timeout: `${limits.statement}`,
      idle_in_transaction_session_timeout: `${limits.idleInTransaction}`,
    }),
    acquireTimeout: Config.succeed(Duration.millis(limits.serveCheckout)),
  }),
);

/** The same for `prepare`, `verify` and the console, which run one statement after another. */
export const commandLayer = withDrizzle(PgClient.layerConfig(pool("command")));

/**
 * Better Auth's own pool, beside Effect's client. Every request with a session reads it here first,
 * so calls that hang on all its connections fail everyone else's after `authCheckout`.
 */
export const authPool = Effect.gen(function* () {
  const url = yield* Config.Redacted("DATABASE_URL");
  const { auth } = yield* connections;

  return yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new Pool({
          connectionString: Redacted.value(url),
          max: auth,
          options: startupOptions,
          lock_timeout: limits.lock,
          statement_timeout: limits.statement,
          idle_in_transaction_session_timeout: limits.idleInTransaction,
          connectionTimeoutMillis: limits.authCheckout,
        }),
    ),
    (pool) => Effect.promise(() => pool.end()),
  );
});

export * as Database from "./Database.ts";

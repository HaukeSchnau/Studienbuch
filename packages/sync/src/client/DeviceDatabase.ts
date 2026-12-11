/**
 * Drizzle on the device's Effect `SqlClient`, whichever SQLite build provides it. Queries are
 * Effects on the caller's fiber, so they join its transaction and fail with typed errors.
 *
 * ```ts
 * const db = yield* DeviceDatabase.make;
 * const rows = yield* db.select().from(Homework).where(eq(Homework.courseId, courseId));
 * ```
 *
 * It uses only the session of Drizzle's `effect-sqlite-wasm` driver, which needs only `unsafe` and
 * `withTransaction`. The driver's entry point would import the wasm client into the native bundle.
 */
import { EffectCache } from "drizzle-orm/cache/core/cache-effect";
import { EffectLogger } from "drizzle-orm/effect-core/logger";
import { effectSQLiteWasmCodecs } from "drizzle-orm/effect-sqlite-wasm/codecs";
import { migrate as drizzleMigrate } from "drizzle-orm/effect-sqlite-wasm/migrator";
import { EffectSQLiteWasmSession } from "drizzle-orm/effect-sqlite-wasm/session";
import { SQLiteDialect } from "drizzle-orm/sqlite-core/dialect";
import { SQLiteEffectDatabase } from "drizzle-orm/sqlite-core/effect/db";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type { Sync } from "../definition/Sync.ts";
import { DeviceSchema } from "./DeviceSchema.ts";

export * as DeviceDatabase from "./DeviceDatabase.ts";

export const make = Effect.gen(function* () {
  const client = yield* SqlClient.SqlClient;
  const dialect = new SQLiteDialect({ codecs: effectSQLiteWasmCodecs });

  const session = new EffectSQLiteWasmSession(
    // The session's type names the wasm client, but it only uses the `SqlClient` part.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    client as ConstructorParameters<typeof EffectSQLiteWasmSession>[0],
    dialect,
    {},
    { logger: yield* EffectLogger, cache: yield* EffectCache },
  );

  return new SQLiteEffectDatabase(dialect, session, {});
}).pipe(Effect.provide(Layer.merge(EffectLogger.Default, EffectCache.Default)));

export type Database = Effect.Success<typeof make>;

/**
 * Applies drizzle-kit's migrations, keyed by their folder names (on Metro, from the `migrations.js`
 * that inlines each SQL file), then re-creates each view and index of `tables` whose stored SQL
 * differs from this build's, in one transaction. Those it doesn't name stay for the build that does.
 */
export const migrate = (
  migrations: Readonly<Record<string, string>>,
  tables: ReadonlyArray<Sync.Any>,
) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql.withTransaction(
      Effect.gen(function* () {
        const db = yield* make;

        yield* drizzleMigrate(
          // The migrator reads only `db.session`, the wasm session `make` built.
          // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- see above
          db as Parameters<typeof drizzleMigrate>[0],
          { migrations: { ...migrations } },
        );

        const stored = new Map(
          (yield* sql<{ readonly name: string; readonly type: string; readonly sql: string }>`
            select name, type, sql from sqlite_schema where type in ('view', 'index')
          `).map((row) => [row.name, row]),
        );

        for (const wanted of DeviceSchema.derived(tables)) {
          const found = stored.get(wanted.name);

          if (found?.sql === wanted.sql) continue;

          if (found !== undefined)
            yield* sql.unsafe(`DROP ${found.type.toUpperCase()} \`${found.name}\``);

          yield* sql.unsafe(wanted.sql);
        }
      }),
    ),
  );

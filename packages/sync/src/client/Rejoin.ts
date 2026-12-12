/**
 * "Neu verbinden" on the device (M5.36): a device that refuses the server's key chain takes it with
 * the root key the app recovered from the Notfallkarte or a passkey, and keeps its outbox, without
 * seals. The chain may end at a key a removed phone holds, so nothing seals until the device holds
 * the key of a renewal the student reviewed: the hold.
 *
 * ```ts
 * yield* Rejoin.swap(recovered.generation) // the account's engine stopped
 * ```
 */
import { AccountKey } from "@stu/e2ee";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import type { Keyring } from "./Keyring.ts";
import { Outbox } from "./Outbox.ts";
import { Rebase } from "./Rebase.ts";

export * as Rejoin from "./Rejoin.ts";

/** A renewal the device kept on the chain it left, and when it kept it. */
export interface Kept extends Keyring.KeptOperation {
  readonly keptAt: number;
}

const KeptRows = Schema.Array(
  Schema.Struct({ generation: Schema.Int, operation: Schema.Json, keptAt: Schema.Int }),
);

const decodeKept = Schema.decodeUnknownEffect(Schema.fromJsonString(KeptRows));
const decodeOperation = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));
const recordJson = Schema.fromJsonString(Schema.toCodecJson(AccountKey.Record));
const decodeRecord = Schema.decodeUnknownEffect(recordJson);
const encodeRecord = Schema.encodeEffect(recordJson);

const encode = (value: Schema.Json) =>
  CanonicalJson.encode(value).pipe(Effect.fromResult, Effect.orDie);

/**
 * Takes the server's chain, whose root key of `generation` the app keeps as `root-key`, with the
 * engine stopped. Rows stay on screen until each space's snapshot, the left chain's keys and seals
 * go, the hold keeps its renewals, and the next start opens and replays everything. It may rerun.
 */
export const swap = Effect.fnUntraced(function* (generation: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const [stood] = yield* sql<{ readonly kept: string }>`
        select kept from sync_rejoin where id = 1
      `;

      const left = yield* sql<{
        readonly generation: number;
        readonly operation: string;
        readonly kept_at: number;
      }>`select generation, operation, kept_at from sync_key_operation order by generation`;

      // A second swap before the review keeps what the first kept, and what the device kept since.
      const kept = new Map<string, Kept>();

      const earlier: ReadonlyArray<Kept> =
        stood === undefined ? [] : yield* Effect.orDie(decodeKept(stood.kept));

      const since = yield* Effect.forEach(
        left,
        (row) =>
          Effect.map(Effect.orDie(decodeOperation(row.operation)), (operation): Kept => ({
            generation: row.generation,
            operation,
            keptAt: row.kept_at,
          })),
        { concurrency: 1 },
      );

      for (const each of [...earlier, ...since]) {
        const key = yield* encode([each.generation, each.operation]);

        if (!kept.has(key)) kept.set(key, each);
      }

      const text = yield* encode(
        [...kept.values()].map(({ generation, operation, keptAt }) => ({
          generation,
          operation,
          keptAt,
        })),
      );

      yield* sql`
        insert into sync_rejoin (id, kept, renewal) values (1, ${text}, null)
        on conflict (id) do update set kept = excluded.kept, renewal = null
      `;
      yield* Rebase.forgetCursors;
      // A renewal on the server's chain can reach the left chain's generation and epochs again, so
      // bytes sealed there would be refused or stored where nothing opens them.
      yield* Outbox.forgetSealedAfter(0);
      yield* sql`delete from sync_space_key`;
      yield* sql`delete from sync_key_box`;
      yield* sql`delete from sync_key_operation`;
      yield* sql`
        update sync_meta set key_generation = ${generation}, opened_with = null where id = 1
      `;
    }),
  );
});

/** The hold, if it stands: the renewals the device kept on the chain it left, oldest first. */
export const hold = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly kept: string }>`select kept from sync_rejoin where id = 1`;

  if (row === undefined) return Option.none<{ readonly kept: ReadonlyArray<Kept> }>();

  return Option.some({ kept: yield* Effect.orDie(decodeKept(row.kept)) });
});

/** Whether the hold stands, so nothing sealed leaves. */
export const holds = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`select 1 from sync_rejoin where id = 1`;

  return rows.length > 0;
});

/**
 * Names `record`, the renewal the student's review sends, as the one whose key lifts the hold. It
 * replaces one named before. Without a hold it names nothing.
 */
export const name = Effect.fnUntraced(function* (record: AccountKey.Record) {
  const sql = yield* SqlClient.SqlClient;
  const text = yield* Effect.orDie(encodeRecord(record));

  yield* sql`update sync_rejoin set renewal = ${text} where id = 1`;
});

/**
 * Lifts the hold if `keys`, which the device holds now, are the named renewal's. Any other key,
 * such as one a renewal by another device or by the server brings, keeps it. Whether it lifted.
 */
export const release = Effect.fnUntraced(function* (keys: AccountKey.Keys) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly renewal: string | null }>`
    select renewal from sync_rejoin where id = 1
  `;

  if (row === undefined || row.renewal === null) return false;
  const named = yield* Effect.orDie(decodeRecord(row.renewal));

  if (!AccountKey.matches(keys, named)) return false;
  yield* sql`delete from sync_rejoin where id = 1`;

  return true;
});

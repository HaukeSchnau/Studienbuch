/**
 * What the run knows of sealed rows, which the server can't read: devices keep the key of each
 * ciphertext they seal (`recording`), and the server's database records each sealed row it stores
 * (`install`). So the run knows what every write the server took holds, and what it was written over.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { CryptoSuite, SealedRow } from "@stu/e2ee";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Invariants } from "./Invariants.ts";
import { Leaks } from "./Leaks.ts";
import { Planner } from "./Planner.ts";

export * as Model from "./Model.ts";

const hash = (ct: Uint8Array) => bytesToHex(sha256(ct));

/** The keys of the ciphertexts devices sealed, by the ciphertext's SHA-256. */
export interface Seals {
  readonly keep: (ct: Uint8Array, key: Uint8Array) => void;
  readonly keyOf: (ct: Uint8Array) => Uint8Array | undefined;
}

export const seals = (): Seals => {
  const keys = new Map<string, Uint8Array>();

  return {
    keep: (ct, key) => {
      keys.set(hash(ct), Uint8Array.from(key));
    },
    keyOf: (ct) => keys.get(hash(ct)),
  };
};

/** A device's suite that keeps the key of each ciphertext it seals, nonce first, in `kept`. */
export const recording = (kept: Seals) =>
  Layer.effect(
    CryptoSuite.Service,
    Effect.map(CryptoSuite.Service, (suite) =>
      CryptoSuite.Service.of({
        ...suite,
        aead: {
          ...suite.aead,
          seal: (key, nonce, plaintext, aad) =>
            Effect.tap(suite.aead.seal(key, nonce, plaintext, aad), (sealed) =>
              Effect.sync(() => {
                const ct = new Uint8Array(nonce.length + sealed.length);
                ct.set(nonce);
                ct.set(sealed, nonce.length);
                kept.keep(ct, key);
              }),
            ),
        },
      }),
    ),
  );

/** Where the history goes that neither a reset of the tables nor a restore of the server empties. */
const archive = "simulation_archive";

/** Whether `table` is one of the history's, a backup's copy included. */
export const isHistory = (table: { readonly schema: string; readonly name: string }) =>
  table.schema === archive || table.name === "simulation_row_history";

/**
 * Has the server's database record each sealed row it stores, in the order it stores them, in
 * `simulation_row_history`, which a restore of the server takes back with the rows, and in an
 * archive that keeps every one. Runs once the engine's tables exist, and empties both.
 */
export const install = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.unsafe(`create sequence if not exists simulation_row_seq`);

  yield* sql.unsafe(`
    create table if not exists simulation_row_history (
      seq bigint primary key, space_id text not null, id text not null, version bigint not null,
      envelope jsonb, ct bytea, written_by_client text, written_by_mutation bigint
    )
  `);

  yield* sql.unsafe(`create schema if not exists ${archive}`);

  yield* sql.unsafe(
    `create table if not exists ${archive}.row_history (like simulation_row_history including all)`,
  );

  yield* sql.unsafe(`truncate simulation_row_history, ${archive}.row_history`);

  yield* sql.unsafe(`
    create or replace function simulation_record_row() returns trigger language plpgsql as $$
    declare
      next bigint := nextval('simulation_row_seq');
    begin
      insert into simulation_row_history values (next, new.space_id, new.id, new.version,
        new.envelope, new.ct, new.written_by_client, new.written_by_mutation);
      insert into ${archive}.row_history values (next, new.space_id, new.id, new.version,
        new.envelope, new.ct, new.written_by_client, new.written_by_mutation);
      return null;
    end
    $$
  `);

  yield* sql.unsafe(`drop trigger if exists simulation_record_row on sync_row`);

  yield* sql.unsafe(`
    create trigger simulation_record_row after insert or update on sync_row
    for each row when (new.tbl = '') execute function simulation_record_row()
  `);
});

const Stored = Schema.Struct({
  seq: Schema.Finite,
  space: Schema.String,
  id: Schema.String,
  version: Schema.Finite,
  envelope: Schema.NullOr(Schema.String),
  ct: Schema.NullOr(Schema.Uint8Array),
  client: Schema.NullOr(Schema.String),
  mutation: Schema.NullOr(Schema.Finite),
});

type Stored = typeof Stored.Type;

const decodeStored = Schema.decodeUnknownEffect(Schema.Array(Stored));

const decodeEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.toCodecJson(SealedRow.Envelope)),
);

const at = (space: string, id: string, version: number) => `${space} ${id} v${version}`;

/** A ciphertext where it is stored, since the row, its envelope and the bytes all go into opening it. */
export interface Ciphertext {
  readonly space: string;
  readonly id: string;
  /** As Postgres writes the `jsonb`. */
  readonly envelope: string | null;
  readonly ct: Uint8Array;
}

const sealedAt = (row: Ciphertext) =>
  `${row.space} ${row.id} ${row.envelope ?? ""} ${hash(row.ct)}`;

/** A note as one write the server took left it. */
export interface Write {
  readonly seq: number;
  readonly space: string;
  readonly id: string;
  readonly client: string | null;
  /** Its JSON, `null` for a delete. */
  readonly note: string | null;
}

/** The sealed rows one run's server stored, and what each holds. */
export const make = (kept: Seals) => {
  const read = new Set<number>();
  /** What an opened ciphertext holds, by `sealedAt`. `None` for one the run can't open. */
  const opened = new Map<string, Option.Option<string>>();
  /** What the writes the server took at each version of a row hold, by `at`. */
  const contents = new Map<string, Set<string>>();
  const notes: Array<Write> = [];

  /** What `ct` holds, opened with the key a device sealed it under. */
  const open = Effect.fnUntraced(function* (row: Stored, ct: Uint8Array) {
    const unopened = (detail: string) => ({
      found: Option.none<string>(),
      violations: [
        {
          invariant: "content",
          place: "postgres sync_row",
          detail: `${at(row.space, row.id, row.version)}: ${detail}`,
        } satisfies Invariants.Violation,
      ],
    });

    const envelope = decodeEnvelope(row.envelope);

    // A build one format ahead wrote it, which no device here opens.
    if (Option.isSome(envelope) && envelope.value.format > SealedRow.format) {
      return { found: Option.none<string>(), violations: [] };
    }

    const key = kept.keyOf(ct);

    if (Option.isNone(envelope) || key === undefined) {
      return unopened("a ciphertext no device sealed");
    }

    const result = yield* Effect.option(
      SealedRow.open(row, envelope.value, ct, Redacted.make(key)),
    );

    return Option.isSome(result)
      ? {
          found: Option.some(Invariants.content(result.value.table, result.value.json)),
          violations: [],
        }
      : unopened("a ciphertext that doesn't open where it was sealed");
  });

  /** Whether the server took `row`'s write over what its base named, if a restore kept it. */
  const lineage = Effect.fnUntraced(function* (
    row: Stored,
    forgotten: ReadonlyArray<Invariants.Forgotten>,
  ) {
    const sql = yield* SqlClient.SqlClient;

    if (row.client === null || row.mutation === null) return [];
    const written = { ...row, live: row.ct !== null, client: row.client, mutation: row.mutation };

    // The write and the one before it, as the server's own history has them since any restore.
    const [self, before] = yield* sql<Invariants.Written & { readonly seq: number }>`
      select seq::float8 as seq, space_id as space, id, version::float8 as version,
        ct is not null as live, written_by_client as client,
        written_by_mutation::float8 as mutation
      from simulation_row_history
      where space_id = ${row.space} and id = ${row.id} and seq <= ${row.seq}
      order by seq desc limit 2
    `;

    if (self?.seq !== row.seq) return [];

    const [logged] = yield* sql<{ readonly detail: string }>`
      select detail::text as detail from command_log
      where client_id = ${written.client} and mutation_id = ${written.mutation}
    `;

    const detail =
      logged?.detail ??
      forgotten.find(
        (entry) => entry.client_id === written.client && entry.mutation_id === written.mutation,
      )?.detail;

    const base =
      detail === undefined ? Option.none() : yield* Invariants.loggedBase(detail, written);

    return Invariants.lineage(written, base, before);
  });

  /**
   * Reads the sealed rows the server stored since the last call: what each holds, and whether the
   * server took each write over what its base named. `forgotten` holds the command log entries
   * `Compaction` deleted.
   */
  const refresh = Effect.fn("Model.refresh")(function* (
    forgotten: ReadonlyArray<Invariants.Forgotten>,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const found: Array<Invariants.Violation> = [];

    // Every number, then the rows not read yet: a transaction still open may commit a lower one.
    const all = yield* sql<{ readonly seq: number }>`
      select seq::float8 as seq from ${sql(archive)}.row_history
    `;

    const fresh = all.map((row) => row.seq).filter((seq) => !read.has(seq));

    if (fresh.length === 0) return found;

    const rows = yield* decodeStored(
      yield* sql`
        select seq::float8 as seq, space_id as space, id, version::float8 as version,
          envelope::text as envelope, ct, written_by_client as client,
          written_by_mutation::float8 as mutation
        from ${sql(archive)}.row_history where ${sql.in("seq", fresh)} order by seq
      `,
    );

    for (const row of rows) {
      read.add(row.seq);

      // The archive keeps writes the server overwrote or a restore took back since, which the scan
      // of the server's tables never sees.
      found.push(...Invariants.plaintextIn(`postgres ${archive}`, row.envelope ?? ""));

      if (row.ct !== null && Leaks.inBytes(row.ct, Leaks.stored)) {
        found.push({
          invariant: "plaintext",
          place: `postgres ${archive}`,
          detail: `${at(row.space, row.id, row.version)}: a marker in its ciphertext`,
        });
      }

      const { seq, space, id, client } = row;

      if (row.ct === null) notes.push({ seq, space, id, client, note: null });
      else {
        const where = sealedAt({ ...row, ct: row.ct });

        if (!opened.has(where)) {
          const result = yield* open(row, row.ct);

          opened.set(where, result.found);
          found.push(...result.violations);
        }

        const holds = opened.get(where) ?? Option.none();

        if (Option.isSome(holds)) {
          const key = at(row.space, row.id, row.version);
          contents.set(key, new Set([...(contents.get(key) ?? []), holds.value]));
          const note = Invariants.contentIn(Planner.Note.name, holds.value);

          if (note !== undefined) notes.push({ seq, space, id, client, note });
        }
      }

      found.push(...(yield* lineage(row, forgotten)));
    }

    return found;
  }, Effect.orDie);

  return {
    refresh,
    /** Every write of a note `refresh` read, and every delete, in the order the server took them. */
    writes: (): ReadonlyArray<Write> => [...notes].sort((a, b) => a.seq - b.seq),
    /** Whether a write the server took at `version` of the row held `shown`. */
    explains: (space: string, id: string, version: number, shown: string) =>
      contents.get(at(space, id, version))?.has(shown) === true,
    /** What a ciphertext the server stored holds, once `refresh` read it. */
    contentOf: (row: Ciphertext) => Option.flatten(Option.fromNullishOr(opened.get(sealedAt(row)))),
  };
};

export type Model = ReturnType<typeof make>;

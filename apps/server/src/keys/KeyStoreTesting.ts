/**
 * Accounts, sessions and key material for tests of the key store and the removals that renew: a
 * chain's first generation from fixed secrets, wrappers of every kind, a sealed notebook, and the
 * renewal a device that holds the key sends.
 */
import { Keys } from "@stu/api/Keys";
import { AccountKey, SpaceKey, Wrapper } from "@stu/e2ee";
import { SyncEpoch } from "@stu/sync/server";
import * as ConfigProvider from "effect/ConfigProvider";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KeyStore } from "./KeyStore.ts";
import { Receipts } from "./Receipts.ts";

export * as KeyStoreTesting from "./KeyStoreTesting.ts";

/** Where `backup` keeps its copy, beside the tables in the test's database. */
const backupSchema = "key_test_backup";

const publicTables = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(
    sql<{ readonly name: string }>`
      select tablename as name from pg_tables where schemaname = 'public' order by tablename
    `,
    (rows) => rows.map(({ name }) => `"${name}"`),
  ),
);

/** Copies every table of the server, as its nightly backup does. */
export const backup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* publicTables;

  yield* sql.unsafe(`drop schema if exists ${backupSchema} cascade`);
  yield* sql.unsafe(`create schema ${backupSchema}`);

  for (const table of tables) {
    yield* sql.unsafe(`create table ${backupSchema}.${table} as select * from public.${table}`);
  }
});

/**
 * Makes the server one no backup was restored on, whatever earlier tests on this database did, so
 * it takes automatic renewals (`KeyStore.quarantined`).
 */
export const neverRestored = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from restore_start where epoch <> ${yield* SyncEpoch.current}`;
});

/**
 * Puts the last `backup` back in place of every table, the restore epoch's id with them, as
 * `pg_restore` does, and starts the server on it, as `prepare` does. `heartbeat` is the last one
 * the backup holds.
 */
export const restoreUntil = Effect.fnUntraced(function* (heartbeat: Option.Option<DateTime.Utc>) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* publicTables;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set local session_replication_role = replica`;
      yield* sql.unsafe(`truncate ${tables.join(", ")}`);

      for (const table of tables) {
        yield* sql.unsafe(
          `insert into public.${table} overriding system value select * from ${backupSchema}.${table}`,
        );
      }
    }),
  );
  yield* SyncEpoch.start(heartbeat);
});

/** `restoreUntil` with a backup that holds no heartbeat. */
export const restore = restoreUntil(Option.none());

/** The server's receipts under a fixed `AUTH_SECRET`, as every test of the key store needs. */
export const receipts = Receipts.layer.pipe(
  Layer.provide(
    ConfigProvider.layer(
      ConfigProvider.fromEnv({ env: { AUTH_SECRET: "a test secret of at least 32 characters" } }),
    ),
  ),
);

export const secret = (fill: number, length = 32) =>
  Redacted.make(new Uint8Array(length).fill(fill));

/** An account's generation 0 from a fixed root key, and its device wrapper. */
export const firstDevice = Effect.fn("KeyStoreTesting.firstDevice")(function* (
  account: string,
  fill: number,
) {
  const keys = yield* AccountKey.derive(secret(fill), account, 0);
  const record = yield* AccountKey.record(keys, "first");

  const device = yield* Wrapper.create(
    { id: `${account}-device`, kind: "device", place: "", credentialId: "" },
    secret(fill + 1),
    keys,
  );

  return { keys, record, device: Keys.Sealed.make(device) };
});

export const device = (id: string, fill: number, keys: AccountKey.Keys) =>
  Effect.map(
    Wrapper.create({ id, kind: "device", place: "", credentialId: "" }, secret(fill), keys),
    (created) => Keys.Sealed.make(created),
  );

const boxJson = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(SpaceKey.KeyBox)));

/**
 * A notebook of `account`'s with key epoch 0, as the sync server stores it once sealed: by
 * default the account owns it and its first sealed write left a key box signed by `keys`.
 */
export const sealedNotebook = Effect.fn("KeyStoreTesting.sealedNotebook")(function* (
  account: string,
  keys: AccountKey.Keys,
  record: AccountKey.Record,
  { role = "owner", box = true }: { readonly role?: string; readonly box?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const space = `nb-${account}-${role}`;
  const key = yield* SpaceKey.generate;
  const sealed = yield* SpaceKey.box(space, [{ epoch: 0, key }], record, keys);

  yield* sql`insert into space (id, kind, version, key_epoch) values (${space}, 'notebook', 1, 0)`;
  yield* sql`insert into space_member (space_id, account_id, role) values (${space}, ${account}, ${role})`;

  if (box) {
    yield* sql`
      insert into sync_row (space_id, tbl, id, version, data)
      values (${space}, '_key', ${`${account}:0`}, 1, ${yield* boxJson(sealed)}::jsonb)
    `;
  }

  return { space, key };
});

/** A passkey's wrapper, from the PRF output `fill` makes. */
export const passkey = (id: string, credentialId: string, fill: number, keys: AccountKey.Keys) =>
  Effect.map(
    Wrapper.create({ id, kind: "prf", place: "", credentialId }, secret(fill), keys),
    (created) => Keys.Sealed.make(created),
  );

/**
 * What a device that holds `keys` and nothing else sends to renew them: the next generation, every
 * listed wrapper and `staged` card endorsed again and sealed to, and for each notebook a box at the
 * epoch after `epoch`, 0 by default, with a new key and the one of `epoch`. `links` are the passkeys
 * at hand there, by the id of each new link, which the app one release back sends none of.
 */
export const renewal = Effect.fn("KeyStoreTesting.renewal")(function* (
  keys: AccountKey.Keys,
  record: AccountKey.Record,
  listed: ReadonlyArray<Keys.Listed>,
  notebooks: ReadonlyArray<{
    readonly space: string;
    readonly key: Redacted.Redacted<Uint8Array>;
    readonly epoch?: number;
  }>,
  staged: ReadonlyArray<Wrapper.Statement> = [],
  links: ReadonlyArray<{
    readonly id: string;
    readonly credentialId: string;
    readonly fill: number;
  }> = [],
) {
  const next = yield* AccountKey.generate(keys.accountId, keys.generation + 1);
  const nextRecord = yield* AccountKey.record(next, { keys, record });

  const sealTo = (statements: ReadonlyArray<Wrapper.Statement>) =>
    Effect.forEach(
      statements,
      (statement) =>
        Effect.gen(function* () {
          const kept = yield* Wrapper.reendorse(statement, record, next);

          return Keys.Sealed.make({ statement: kept, seal: yield* Wrapper.seal(kept, next) });
        }),
      { concurrency: 1 },
    );

  const wrappers = yield* sealTo(listed.map(({ statement }) => statement));

  const boxes = yield* Effect.forEach(
    notebooks,
    ({ space, key, epoch = 0 }) =>
      Effect.flatMap(SpaceKey.generate, (fresh) =>
        SpaceKey.box(
          space,
          [
            { epoch: epoch + 1, key: fresh },
            { epoch, key },
          ],
          nextRecord,
          next,
        ),
      ),
    { concurrency: 1 },
  );

  const renewed = { record: nextRecord, wrappers, boxes, staged: yield* sealTo(staged) };

  const made = yield* Effect.forEach(
    links,
    ({ id, credentialId, fill }) => passkey(id, credentialId, fill, next),
    { concurrency: 1 },
  );

  return {
    next,
    record: nextRecord,
    rotation: Keys.Rotation.make(links.length === 0 ? renewed : { ...renewed, links: made }),
  };
});

/** Another Notfallkarte of the account, from the card `fill` makes, saved in `place`. */
export const cardFrom = (
  id: string,
  fill: number,
  keys: AccountKey.Keys,
  place: "card" | "passwordManager" = "card",
) =>
  Effect.map(
    Wrapper.create({ id, kind: "code", place, credentialId: "" }, secret(fill, 16), keys),
    (created) => Keys.Sealed.make(created),
  );

/** A passkey as Better Auth's registration stores it. */
export const passkeyRow = (account: string, id: string, credentialId: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
        "backedUp", transports, "createdAt", aaguid)
      values (${id}, 'key', ${account}, ${credentialId}, 0, 'multiDevice', true, 'internal,hybrid',
        now(), 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4')
    `,
  );

/** An account without an address, as a sign-up without one leaves it. */
export const withoutAddress = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_user (id, name, email, "emailVerified")
      values (${id}, '', ${`${id}x9@konto.placeholder.invalid`}, false)
    `,
  );

/** A card's login as the device sends it: 32 bytes, base64url. */
export const loginOf = (fill: number) => Base64Url.encode(new Uint8Array(32).fill(fill));

/** A session of the account that signed in `minutes` ago. */
export const signedIn = (account: string, minutes: number) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => {
    const id = `${account}-${minutes}`;

    return Effect.as(
      sql`
        insert into auth_session (id, "expiresAt", token, "createdAt", "userId")
        values (${id}, now() + interval '90 days', ${id}, now() - make_interval(mins => ${minutes}),
          ${account})
      `,
      id,
    );
  });

/** A session of the account that signs in now, on the device `name`, by `way` (`auth_session.way`). */
export const signsIn = (account: string, name: string, way: "password" | "passkey" = "password") =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => {
    const id = `${account}-${name}`;

    return Effect.as(
      sql`
        insert into auth_session (id, "expiresAt", token, "userId", way)
        values (${id}, now() + interval '90 days', ${id}, ${account}, ${way})
      `,
      id,
    );
  });

/** `KeyStore.fetchSeals` for a new device, which signs in for it and out again. */
export const fetchSeals = (account: string, method: Keys.Method) =>
  Effect.acquireUseRelease(
    signsIn(account, "fetching"),
    (session) => KeyStore.fetchSeals(account, session, method),
    (session) =>
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`delete from auth_session where id = ${session}`,
      ).pipe(Effect.orDie),
  );

/** The ids of the account's sessions. */
export const sessions = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from auth_session where "userId" = ${account} order by id
    `,
  ).pipe(Effect.map((rows) => rows.map(({ id }) => id)));

/**
 * Where each of the account's cards stands, by the code `fill` makes: it `counts` once confirmed,
 * only `opens` the notebook until then, or is `gone`. `dead` counts the cards the server calls
 * confirmed that none of the codes opens.
 */
export const cardsOf = Effect.fnUntraced(function* (account: string, fills: ReadonlyArray<number>) {
  const seals = yield* fetchSeals(account, Keys.RecoveryCode.make({}));
  const { wrappers } = yield* KeyStore.state(account, Option.none());
  const confirmed = new Set<string>();

  for (const { statement, confirmed: counts } of wrappers) {
    if (statement.kind === Wrapper.kindByte.code && counts) confirmed.add(statement.id);
  }

  const opened = new Set<string>();

  const cards = yield* Effect.forEach(
    fills,
    Effect.fnUntraced(function* (fill) {
      for (const { statement, seal } of seals.wrappers) {
        const key = yield* Effect.option(
          Wrapper.recover("code", secret(fill, 16), account, statement, seal, seals.records),
        );

        if (Option.isNone(key)) continue;
        opened.add(statement.id);

        return confirmed.has(statement.id) ? ("counts" as const) : ("opens" as const);
      }

      return "gone" as const;
    }),
    { concurrency: 1 },
  );

  return { cards, dead: [...confirmed].filter((id) => !opened.has(id)).length };
});

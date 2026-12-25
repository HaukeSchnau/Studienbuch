/**
 * The server's side of an account's keys: it stores key records, wrappers and seals after checking
 * every signature it can, and hands out seals for an unlock. It never holds a root key, a seed or a
 * PRF output, except for demo accounts, whose seed publishes generation 0 through `publishFirst`
 * like a first device does (ADR 0027).
 */
import { Keys } from "@stu/api/Keys";
import { Notebook } from "@stu/core";
import { AccountKey, CryptoSuite, SpaceKey, Wrapper } from "@stu/e2ee";
import { Protocol } from "@stu/sync";
import { Rekey, SyncEpoch } from "@stu/sync/server";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { CardLogins } from "../auth/CardLogins.ts";
import { AccountLock } from "../account/AccountLock.ts";
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Receipts } from "./Receipts.ts";

export * as KeyStore from "./KeyStore.ts";

const recordJson = Schema.toCodecJson(AccountKey.Record);
const statementJson = Schema.toCodecJson(Wrapper.Statement);
const sealJson = Schema.toCodecJson(Wrapper.Seal);

// Stored rows were checked on the way in, so one that doesn't decode is a defect.
const decodeRecord = (json: typeof recordJson.Encoded) =>
  Effect.orDie(Schema.decodeEffect(recordJson)(json));

const decodeStatement = (json: typeof statementJson.Encoded) =>
  Effect.orDie(Schema.decodeEffect(statementJson)(json));

const decodeSeal = (json: typeof sealJson.Encoded) =>
  Effect.orDie(Schema.decodeEffect(sealJson)(json));

const jsonText = <S extends Schema.Top>(schema: S) => {
  const encode = Schema.encodeEffect(Schema.fromJsonString(schema));

  return (value: S["Type"]) => Effect.orDie(encode(value));
};

/**
 * How long the server keeps a renewal to send again, and quarantines renewals after a restore. One
 * sent again starts its days anew: the backup took it back, so the server really receives it anew.
 */
export const keptDays = 35;

const keptJson = Schema.toCodecJson(Keys.Kept);

const decodeKept = (json: typeof keptJson.Encoded) =>
  Effect.orDie(Schema.decodeEffect(keptJson)(json));

const recordText = jsonText(recordJson);
const statementText = jsonText(statementJson);
const sealText = jsonText(sealJson);
const keptText = jsonText(keptJson);
const epochsText = jsonText(Schema.Record(Schema.String, Schema.Int));

/** Device-chosen ids follow the sync engine's rule: 1 to 64 characters. */
const isId = (id: string) => id.length >= 1 && id.length <= 64;

/** The kinds `Keys.fetchSeals` opens with. */
const methodKind = { Passkey: "prf", RecoveryCode: "code" } as const;

/** Whether two records are one generation of one account with the same keys and flag. */
const sameRecord = (a: AccountKey.Record, b: AccountKey.Record) =>
  a.format === b.format &&
  a.suite === b.suite &&
  a.accountId === b.accountId &&
  a.generation === b.generation &&
  a.reset === b.reset &&
  sameBytes(a.signingKey, b.signingKey) &&
  sameBytes(a.sealingKey, b.sealingKey);

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/** Whether `record` is a self-signed generation 0 of `account` that starts a chain. */
const isFirstRecord = Effect.fn("KeyStore.isFirstRecord")(function* (
  account: string,
  record: AccountKey.Record,
) {
  if (
    record.accountId !== account ||
    record.generation !== 0 ||
    record.reset ||
    record.link !== undefined
  ) {
    return false;
  }

  return yield* AccountKey.verify(record).pipe(
    Effect.catchTags({
      "E2ee.Malformed": () => Effect.succeed(false),
      "E2ee.Unsupported": () => Effect.succeed(false),
    }),
  );
});

/**
 * Whether a statement is one this server accepts for `account` at the generation of `newest`: its
 * fields fit its kind, it was created and endorsed at that generation, and the endorsement verifies.
 */
const isStatement = Effect.fn("KeyStore.isStatement")(function* (
  account: string,
  statement: Wrapper.Statement,
  newest: AccountKey.Record,
) {
  const fits =
    statement.accountId === account &&
    isId(statement.id) &&
    statement.anchorGeneration === newest.generation &&
    (statement.kind === Wrapper.kindByte.device
      ? statement.place === "" && statement.credentialId === "" && statement.anchor === undefined
      : statement.kind === Wrapper.kindByte.prf
        ? statement.place === "" && statement.credentialId !== "" && statement.anchor !== undefined
        : statement.kind === Wrapper.kindByte.code &&
          (statement.place === "card" || statement.place === "passwordManager") &&
          statement.credentialId === "" &&
          statement.anchor !== undefined);

  if (!fits) return false;

  return yield* Wrapper.verify(statement, newest).pipe(
    Effect.catchTags({
      "E2ee.Malformed": () => Effect.succeed(false),
      "E2ee.Unsupported": () => Effect.succeed(false),
    }),
  );
});

// A seal is an X-Wing encapsulation, and a nonce, the 32-byte root key and its tag (`Wrapper`).
const sealLength = { enc: 1120, ct: 12 + 32 + 16 };

const isSeal = (account: string, wrapper: Keys.Sealed, generation: number) =>
  wrapper.seal.format === Wrapper.format &&
  wrapper.seal.suite === CryptoSuite.id &&
  wrapper.seal.wrapperId === wrapper.statement.id &&
  wrapper.seal.accountId === account &&
  wrapper.seal.generation === generation &&
  wrapper.seal.enc.length === sealLength.enc &&
  wrapper.seal.ct.length === sealLength.ct;

/**
 * Holds the caller's session for share until the transaction ends, and answers whether it lasts.
 * A removal deletes the session, so a key write racing it either lands first, bound to a session
 * that then ends, or finds the session gone.
 */
const holdSession = Effect.fn("KeyStore.holdSession")(function* (account: string, session: string) {
  const sql = yield* SqlClient.SqlClient;

  const [held] = yield* sql`
    select 1 from auth_session where id = ${session} and "userId" = ${account} for share
  `;

  return held !== undefined;
});

/**
 * Stores a checked wrapper and its seal, with the session that added it and the digest that confirms
 * a new card later. Sending it again changes nothing. Another statement under a taken id, or a second
 * device wrapper from one session, is `Invalid`: a device on a new session sends its key under a new
 * id, and the old one goes with the first renewal after its session ends.
 */
const insertWrapper = Effect.fn("KeyStore.insertWrapper")(function* (
  account: string,
  wrapper: Keys.Sealed,
  session: string | null,
  unconfirmedLogin: string | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const { statement, seal } = wrapper;

  if (statement.kind === Wrapper.kindByte.device && session !== null) {
    const [made] = yield* sql`
      select 1 from key_wrapper
      where created_by_session = ${session} and kind = ${statement.kind} and id <> ${statement.id}
    `;

    if (made !== undefined) return yield* Keys.Invalid.make({ reason: "limit" });
  }

  yield* sql`
    insert into key_wrapper (account_id, id, kind, credential_id, statement, created_by_session,
      unconfirmed_login)
    values (${account}, ${statement.id}, ${statement.kind}, ${statement.credentialId},
      ${yield* statementText(statement)}, ${session}, ${unconfirmedLogin})
    on conflict (account_id, id) do nothing
  `;

  const [stored] = yield* sql<{ readonly statement: typeof statementJson.Encoded }>`
    select statement from key_wrapper where account_id = ${account} and id = ${statement.id}
  `;

  if (stored === undefined) return yield* Effect.die("A wrapper vanished inside its transaction");

  if (!sameBytes((yield* decodeStatement(stored.statement)).publicKey, statement.publicKey)) {
    return yield* Keys.Invalid.make({ reason: "id" });
  }

  yield* sql`
    insert into key_wrapper_seal (account_id, wrapper_id, generation, seal)
    values (${account}, ${statement.id}, ${seal.generation}, ${yield* sealText(seal)})
    on conflict (account_id, wrapper_id, generation) do nothing
  `;
});

/**
 * Deletes the account's code wrappers of any other card than the statement's, with their seals,
 * remembers their public keys as retired, and answers whether there were any. The same card saved
 * twice derives the same public key, so its other wrappers stay.
 */
const retireOtherCards = Effect.fn("KeyStore.retireOtherCards")(function* (
  account: string,
  statement: Wrapper.Statement,
) {
  const sql = yield* SqlClient.SqlClient;

  const codes = yield* sql<{
    readonly id: string;
    readonly statement: typeof statementJson.Encoded;
  }>`
    select id, statement from key_wrapper
    where account_id = ${account} and kind = ${statement.kind} and id <> ${statement.id}
  `;

  const retired: Array<string> = [];

  for (const code of codes) {
    if (!sameBytes((yield* decodeStatement(code.statement)).publicKey, statement.publicKey)) {
      retired.push(code.id);
    }
  }

  yield* retire(account, retired);

  return retired.length > 0;
});

/** Deletes the account's code wrappers `ids` with their seals, and remembers them as retired. */
const retire = Effect.fn("KeyStore.retire")(function* (
  account: string,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  if (ids.length === 0) return;

  const keys = yield* sql<{ readonly statement: typeof statementJson.Encoded }>`
    delete from key_wrapper where account_id = ${account} and id in ${sql.in(ids)}
    returning statement
  `;

  for (const { statement: retiredStatement } of keys) {
    const digest = yield* cardDigest(yield* decodeStatement(retiredStatement));

    yield* sql`
      insert into retired_card (account_id, digest) values (${account}, ${digest})
      on conflict (account_id, digest) do nothing
    `;
  }
});

/** What `retired_card` keeps of a card: the SHA-256 of its wrapper's public key. */
const cardDigest = Effect.fn("KeyStore.cardDigest")(function* (statement: Wrapper.Statement) {
  const crypto = yield* Crypto.Crypto;

  return yield* Effect.orDie(crypto.digest("SHA-256", statement.publicKey));
});

/** Whether a newer card retired the statement's card, which then never comes back. */
const isRetired = Effect.fn("KeyStore.isRetired")(function* (
  account: string,
  statement: Wrapper.Statement,
) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql`
    select 1 from retired_card
    where account_id = ${account} and digest = ${yield* cardDigest(statement)}
  `;

  return row !== undefined;
});

/** The account's cards the student hasn't confirmed, each with the digest that confirms it. */
export const unconfirmedCards = Effect.fn("KeyStore.unconfirmedCards")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{
    readonly id: string;
    readonly login: string;
    readonly session: string | null;
    readonly statement: typeof statementJson.Encoded;
  }>`
    select id, unconfirmed_login as login, created_by_session as session, statement
    from key_wrapper
    where account_id = ${account} and unconfirmed_login is not null
    order by created_at, id
  `;
});

/**
 * Makes the card's login the account's only card login, so the old card's goes. Answers the sessions
 * that ended with the old card.
 */
const replaceLogin = Effect.fn("KeyStore.replaceLogin")(function* (
  account: string,
  session: string,
  login: Option.Option<string>,
) {
  const waiting = yield* unconfirmedCards(account);

  const replaced = Option.isNone(login)
    ? Option.none<ReadonlyArray<CardLogins.Ended>>()
    : yield* CardLogins.replace(
        account,
        login.value,
        session,
        waiting.map((card) => card.login),
      );

  // The app one release back sends no login, and knows no newer reason than `statement`.
  if (Option.isNone(replaced)) return yield* Keys.Invalid.make({ reason: "statement" });

  return replaced.value;
});

const boxJson = Schema.toCodecJson(SpaceKey.KeyBox);

/**
 * Whether `record` may start the account's chain: none of the key boxes the account wrote into a
 * sealed notebook it owns is signed by another key. Only owned notebooks count, so a notebook the
 * account merely reads can't block it, and a key epoch without any box to compare with doesn't.
 */
const sealedBy = Effect.fn("KeyStore.sealedBy")(function* (
  account: string,
  record: AccountKey.Record,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly box: typeof boxJson.Encoded }>`
    select r.data as box
    from space_member m
    join space s on s.id = m.space_id
    join sync_row r on r.space_id = s.id and r.tbl = ${Protocol.keyBoxTable}
      and r.data is not null
    where m.account_id = ${account} and m.role = 'owner' and s.kind = ${Notebook.Space.name}
      and s.key_epoch is not null
  `;

  const boxes: Array<SpaceKey.KeyBox> = [];

  for (const { box } of rows) {
    const decoded = yield* Effect.option(Schema.decodeEffect(boxJson)(box));

    if (Option.isSome(decoded) && decoded.value.author === account) boxes.push(decoded.value);
  }

  if (boxes.length === 0) return true;

  for (const box of boxes) {
    if (yield* SpaceKey.verifyBox(box, record)) return true;
  }

  return false;
});

/** A first device's wrapper, and the session that sends it. */
export interface First {
  readonly wrapper: Keys.Sealed;
  readonly session: string;
}

/**
 * Publishes generation 0 of an account's chain in one transaction, with its first wrapper when
 * given. The same keys again change nothing (the demo seed runs on every deploy, and WebKit signs
 * with fresh randomness); other keys, or a wrapper after generation 0, are `ChainExists`.
 */
export const publishFirst = Effect.fn("KeyStore.publishFirst")(function* (
  account: string,
  record: AccountKey.Record,
  first: Option.Option<First>,
) {
  const sql = yield* SqlClient.SqlClient;

  if (!(yield* isFirstRecord(account, record))) {
    return yield* Keys.Invalid.make({ reason: "record" });
  }

  if (Option.isSome(first)) {
    if (!(yield* isStatement(account, first.value.wrapper.statement, record))) {
      return yield* Keys.Invalid.make({ reason: "statement" });
    }

    if (!isSeal(account, first.value.wrapper, record.generation)) {
      return yield* Keys.Invalid.make({ reason: "seal" });
    }
  }

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* AccountLock.hold(account, "share"))) return yield* Keys.SignedOut.make();

      if (Option.isSome(first) && !(yield* holdSession(account, first.value.session))) {
        return yield* Keys.SignedOut.make();
      }

      const [held] = yield* sql`
        select 1 from account_key where account_id = ${account} and generation = 0
      `;

      if (held === undefined && !(yield* sealedBy(account, record))) {
        return yield* Keys.KeysLost.make();
      }

      // A concurrent first publish of the same account waits here for the other to commit.
      yield* sql`
        insert into account_key (account_id, generation, record)
        values (${account}, 0, ${yield* recordText(record)})
        on conflict (account_id, generation) do nothing
      `;

      const stored = yield* sql<{
        readonly generation: number;
        readonly record: typeof recordJson.Encoded;
      }>`
        select generation, record from account_key where account_id = ${account}
        order by generation
      `;

      const [zero] = stored;

      if (zero === undefined) {
        return yield* Effect.die("A key record vanished inside its transaction");
      }

      if (!sameRecord(yield* decodeRecord(zero.record), record)) {
        return yield* Keys.ChainExists.make();
      }

      if (Option.isSome(first)) {
        // A wrapper endorsed by generation 0 after a renewal would hold a root key nobody uses.
        if (stored.length > 1) return yield* Keys.ChainExists.make();

        yield* insertWrapper(account, first.value.wrapper, first.value.session);
      }
    }),
  );
});

/** The account's key records, oldest generation first. */
const records = Effect.fn("KeyStore.records")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly record: typeof recordJson.Encoded }>`
    select record from account_key where account_id = ${account} order by generation
  `;

  return yield* Effect.forEach(rows, (row) => decodeRecord(row.record), { concurrency: 1 });
});

/** The account's newest key record, locked for update (`AccountLock.newestKey`), so key changes queue. */
const lockNewest = Effect.fn("KeyStore.lockNewest")(function* (account: string) {
  const stored = yield* AccountLock.newestKey(account, "update");

  return Option.isNone(stored) ? Option.none() : Option.some(yield* decodeRecord(stored.value));
});

/**
 * The account's newest key record, held for share until the transaction ends (`AccountLock`). A
 * renewal that locks it later waits for that transaction, and one that commits while this read is
 * under way goes unseen. `rotate` reads the newest generation again after taking its lock, and
 * locks spaces before `account_key` in the order a Seal does, or the two would deadlock.
 */
export const newest = Effect.fn("KeyStore.newest")(function* (account: string) {
  const stored = yield* AccountLock.newestKey(account, "share");

  return Option.isNone(stored) ? Option.none() : Option.some(yield* decodeRecord(stored.value));
});

/**
 * Whether a renewal seals its new key to the wrapper: to a device's own and to the Notfallkarte,
 * which the student sees in "Geräte und Schlüssel". Never to a passkey link: the server can't tell
 * which passkey a link's key came from, so a passkey links itself again once it is used after the
 * renewal (ADR 0043).
 */
const carries = ({ kind }: Wrapper.Statement) => kind !== Wrapper.kindByte.prf;

/**
 * The wrappers that open the notebook, oldest first: a device's only while its session lasts, since
 * "Geräte" can't remove an unlisted one. Not a passkey wrapper an empty PRF output made, whose seals
 * the server opens (`scanEmptyPrf`).
 */
const listed = Effect.fn("KeyStore.listed")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly statement: typeof statementJson.Encoded;
    readonly createdAt: Date;
    readonly session: string | null;
    readonly confirmed: boolean;
  }>`
    select w.statement, w.created_at as "createdAt", w.created_by_session as session,
      w.unconfirmed_login is null as confirmed
    from key_wrapper w
    where w.account_id = ${account}
      and (w.kind <> ${Wrapper.kindByte.device} or w.created_by_session is null or exists (
        select 1 from auth_session s where s.id = w.created_by_session and s."expiresAt" > now()
      ))
    order by w.created_at, w.id
  `;

  const all = yield* Effect.forEach(
    rows,
    ({ statement, createdAt, session, confirmed }) =>
      Effect.map(decodeStatement(statement), (decoded) => ({
        statement: decoded,
        createdAt: DateTime.fromDateUnsafe(createdAt),
        session,
        confirmed,
      })),
    { concurrency: 1 },
  );

  return yield* Effect.filter(all, ({ statement }) =>
    Effect.map(Wrapper.fromEmptyPrf(statement), (empty) => !empty),
  );
});

/**
 * Whether a sealed space of the account is below an epoch a renewal sent again had opened there, as
 * when a restore took back the space's epochs and a device opened it again before the renewals were
 * sent again. A device that holds the newer epoch seals nothing there until it is reached.
 */
const belowResent = Effect.fn("KeyStore.belowResent")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql`
    select 1 from key_resent r
    cross join lateral jsonb_each(r.awaited_epochs) as awaited
    join space s on s.id = awaited.key
    join space_member m on m.space_id = s.id and m.account_id = r.account_id
    where r.account_id = ${account} and s.key_epoch < awaited.value::int
    limit 1
  `;

  return row !== undefined;
});

/**
 * Whether a removal, or another change that ended sessions or retired a card, made the account's
 * root key due for renewal, or a space is still `belowResent`, which each renewal brings one epoch
 * closer. Until then the account's sealed writes wait (`Ports.AccountKeys.renewing`).
 */
export const renewalDue = Effect.fn("KeyStore.renewalDue")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const [due] = yield* sql`select 1 from key_renewal where account_id = ${account}`;

  return due !== undefined || (yield* belowResent(account));
});

/**
 * The account's stagings of new cards that wait for their read-back, each with the session that
 * staged it: every one (`all`), and the newest of each card (`newest`). A card staged again from a
 * new session, as after "Kurz bestätigen", has two while the old session lasts.
 */
const stagedCards = Effect.fn("KeyStore.stagedCards")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly session: string;
    readonly statement: typeof statementJson.Encoded;
  }>`
    select p.session_id as session, p.statement from pending_card p
    join auth_session s on s.id = p.session_id
    where s."userId" = ${account}
    order by p.created_at, p.session_id
  `;

  const all = yield* Effect.forEach(
    rows,
    (row) => Effect.map(decodeStatement(row.statement), (statement) => ({ ...row, statement })),
    { concurrency: 1 },
  );

  return { all, newest: [...new Map(all.map((card) => [card.statement.id, card])).values()] };
});

/**
 * Whether a renewal sent again after a restore dropped the account's Notfallkarte, made in the time
 * the restore took back, and the account has none since (`resend`).
 */
const droppedCard = Effect.fn("KeyStore.droppedCard")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql`
    select 1 from key_resent
    where account_id = ${account} and dropped_card and not exists (
      select 1 from key_wrapper where account_id = ${account} and kind = ${Wrapper.kindByte.code}
    )
  `;

  return row !== undefined;
});

/**
 * The account's passkeys that opened the notebook until a renewal and weren't used since, by
 * credential id, with the renewal's time. One that links again, or is gone, no longer counts.
 */
export const droppedLinks = Effect.fn("KeyStore.droppedLinks")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly credentialId: string; readonly at: Date }>`
    select d.credential_id as "credentialId", d.dropped_at as at from dropped_link d
    join auth_passkey p on p."userId" = d.account_id and p."credentialID" = d.credential_id
    where d.account_id = ${account} and not exists (
      select 1 from key_wrapper w
      where w.account_id = d.account_id and w.kind = ${Wrapper.kindByte.prf}
        and w.credential_id = d.credential_id
    )
  `;

  return new Map(rows.map(({ credentialId, at }) => [credentialId, DateTime.fromDateUnsafe(at)]));
});

/** Notes in `dropped_link` the links the renewal under way leaves out, before it deletes them. */
const noteLinks = Effect.fn("KeyStore.noteLinks")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const linked = (yield* listed(account)).flatMap(({ statement }) =>
    carries(statement) ? [] : [statement.credentialId],
  );

  yield* sql`
    insert into dropped_link (account_id, credential_id)
    select ${account}, credential from unnest(${[...new Set(linked)]}::text[]) as credential
    on conflict (account_id, credential_id) do update set dropped_at = excluded.dropped_at
  `;
});

/**
 * What `Keys.state` answers `session`: the chain, the wrappers and staged cards a renewal seals to,
 * and whether one is due, with the passkey links that open the notebook only until then. A card a
 * renewal by an older server left under an older generation doesn't wait any more (`confirmCard`).
 * The console asks without a session, so nothing is `own`.
 */
export const state = Effect.fn("KeyStore.state")(function* (
  account: string,
  session: Option.Option<string>,
) {
  const chain = yield* records(account);
  const newest = chain.at(-1)?.generation;
  const renewal = yield* renewalDue(account);

  const all = (yield* listed(account)).map(
    ({ statement, createdAt, session: boundTo, confirmed }) =>
      Keys.Listed.make({
        statement,
        createdAt,
        confirmed,
        own:
          statement.kind === Wrapper.kindByte.device &&
          boundTo !== null &&
          Option.contains(session, boundTo),
      }),
  );

  return Keys.State.make({
    records: chain,
    wrappers: renewal ? all.filter(({ statement }) => carries(statement)) : all,
    untilRenewal: renewal ? all.filter(({ statement }) => !carries(statement)) : [],
    droppedLink: (yield* droppedLinks(account)).size > 0,
    renewal,
    renewalWaitsUntil: Option.isSome(session)
      ? Option.getOrNull(yield* renewalWaitsUntil(account, session.value))
      : null,
    newPasswordUntil: Option.getOrNull(yield* FreshSignIn.newPasswordUntil(account)),
    droppedCard: yield* droppedCard(account),
    restoredTo: Option.getOrNull(Option.flatMap(yield* recentRestore, (each) => each.dataUntil)),
    staged: (yield* stagedCards(account)).newest
      .map((card) => card.statement)
      .filter((statement) => statement.endorsedGeneration === newest),
  });
});

/**
 * Makes the account's root key due for renewal after a removal, or a change that ended sessions or
 * retired a card, in the caller's transaction, once the account has one: a device that ended may
 * hold it, wrapper or not, as a public computer does. A demo account's key never changes (ADR 0027).
 */
export const removed = Effect.fn("KeyStore.removed")(function* (
  account: string,
  /** The SHA-256 of each ended session's token, which the renewal keeps (`Keys.Ended`). */
  ended: ReadonlyArray<string> = [],
  /** The session whose step this is, which may add its device before the renewal (`admit`). */
  by: string | null = null,
) {
  const sql = yield* SqlClient.SqlClient;

  if (yield* DemoAccounts.isDemo(account)) return;

  yield* sql`
    insert into key_renewal (account_id, ended_sessions, due_by)
    select ${account}, ${ended}::text[], ${by}
    where exists (select 1 from account_key where account_id = ${account})
    on conflict (account_id) do update
      set ended_sessions = key_renewal.ended_sessions || excluded.ended_sessions,
        due_at = excluded.due_at, due_by = excluded.due_by
  `;
});

/** Deletes the wrappers of `cards` and keeps them as retired, in the caller's transaction. */
export const retireCards = Effect.fn("KeyStore.retireCards")(function* (
  account: string,
  cards: "none" | "unconfirmed" | "all",
) {
  const sql = yield* SqlClient.SqlClient;

  if (cards === "none") return;

  const codes =
    cards === "unconfirmed"
      ? yield* unconfirmedCards(account)
      : yield* sql<{ readonly id: string }>`
          select id from key_wrapper
          where account_id = ${account} and kind = ${Wrapper.kindByte.code}
        `;

  yield* retire(
    account,
    codes.map(({ id }) => id),
  );
});

/**
 * Deletes every passkey link (`prf` wrapper) of the account with its seals, in the caller's
 * transaction once its passkeys went, as confirming an address deletes them (`Auth`).
 */
const passkeysDeleted = Effect.fn("KeyStore.passkeysDeleted")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from key_wrapper where account_id = ${account} and kind = ${Wrapper.kindByte.prf}`;
});

/**
 * What opens the account's notebook besides its devices: a Notfallkarte the student confirmed, or a
 * passkey it still has, `untilRenewal` where one is due. Nobody may have the code of a card that
 * waits. An account that hasn't `started` a key has nothing to open yet.
 */
const openedBy = Effect.fn("KeyStore.openedBy")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const due = yield* renewalDue(account);
  const wrappers = yield* listed(account);
  const [key] = yield* sql`select 1 from account_key where account_id = ${account} limit 1`;

  const passkeys = yield* sql<{ readonly credentialId: string }>`
    select "credentialID" as "credentialId" from auth_passkey where "userId" = ${account}
  `;

  const has = new Set(passkeys.map(({ credentialId }) => credentialId));

  const linked = wrappers.some(
    ({ statement }) => statement.kind === Wrapper.kindByte.prf && has.has(statement.credentialId),
  );

  return {
    started: key !== undefined,
    card: wrappers.some(
      ({ statement, confirmed }) => confirmed && statement.kind === Wrapper.kindByte.code,
    ),
    // A renewal due leaves every passkey link out, so none counts until the passkey is used after it.
    passkey: linked && !due,
    untilRenewal: linked && due,
  };
}, Effect.provide(CryptoSuite.layer));

/**
 * Until when `session` renews nothing (ADR 0056). A reset signs every device out, and whoever holds
 * an unlocked phone can pass it. A renewal from there would take the notebook from a student who
 * opens it with a passkey only, so it waits for the passkey, or for the day the password waits too.
 */
const renewalWaitsUntil = Effect.fn("KeyStore.renewalWaitsUntil")(function* (
  account: string,
  session: string,
) {
  const { untilRenewal, card } = yield* openedBy(account);

  return untilRenewal && !card
    ? yield* FreshSignIn.unprovenUntil(account, session)
    : Option.none<DateTime.Utc>();
});

/**
 * Moves the passkey links and cards the device added under its session `from` to `to`, which
 * replaced it there, a staged card too. So "Geräte und Schlüssel" still says which device added them.
 * `Auth` checked that one request held both tokens. A removal that came first ended `from`, and
 * nothing moves. The device sends its own wrapper under `to` itself.
 */
const sessionReplaced = Effect.fn("KeyStore.sessionReplaced")(function* (
  account: string,
  { from, to }: { readonly from: string; readonly to: string },
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* AccountLock.hold(account, "update"))) return;

      if (!(yield* holdSession(account, from)) || !(yield* holdSession(account, to))) return;

      yield* sql`
        update key_wrapper set created_by_session = ${to}
        where account_id = ${account} and created_by_session = ${from}
          and kind <> ${Wrapper.kindByte.device}
      `;
      yield* sql`
        update pending_card set session_id = ${to}
        where session_id = ${from}
          and not exists (select 1 from pending_card where session_id = ${to})
      `;
    }),
  );
});

/** What `Auth`'s changes to ways in need of the keys, handed to it by `main.ts` (`Auth.KeySteps`). */
export const authSteps = { removed, passkeysDeleted, sessionReplaced, openedBy };

/**
 * Takes the account (`AccountLock.hold`) and the caller's session (`holdSession`) in the caller's
 * transaction, so a removal or a sign-out of that session waits for it or came first.
 */
export const holdCaller = Effect.fn("KeyStore.holdCaller")(function* (
  account: string,
  session: string,
  mode: AccountLock.Mode,
) {
  if (!(yield* AccountLock.hold(account, mode))) return yield* Keys.SignedOut.make();

  if (!(yield* holdSession(account, session))) return yield* Keys.SignedOut.make();
});

/**
 * Whether the session signed in after the newest reason for the account's renewal due, or its own
 * step was that reason, such as a new password, whose session is a moment older than the renewal.
 */
const signedInSinceDue = Effect.fn("KeyStore.signedInSinceDue")(function* (
  account: string,
  session: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [before] = yield* sql`
    select 1 from key_renewal r join auth_session s on s.id = ${session}
    where r.account_id = ${account} and s."createdAt" <= r.due_at
      and s.id is distinct from r.due_by
  `;

  return before === undefined;
});

/**
 * Holds the caller (`holdCaller`) for a new wrapper, which the next renewal may seal to. A passkey or
 * card needs a fresh sign-in, and no renewal due. While one is due, a device's own needs one from
 * after that (`signedInSinceDue`). An older session sends it again after the renewal.
 */
const admit = Effect.fn("KeyStore.admit")(function* (
  account: string,
  session: string,
  wrapper: Keys.Sealed,
  mode: AccountLock.Mode,
) {
  yield* holdCaller(account, session, mode);

  const { statement } = wrapper;

  if (statement.kind === Wrapper.kindByte.device) {
    return (yield* signedInSinceDue(account, session)) ? undefined : yield* Keys.Stale.make();
  }

  // Before the sign-in's age, or a device that was offline longer would never hear of it.
  if (statement.kind === Wrapper.kindByte.code && (yield* isRetired(account, statement))) {
    return yield* Keys.Invalid.make({ reason: "statement" });
  }

  if (!(yield* FreshSignIn.isFresh(account, session))) return yield* Keys.NotFresh.make();

  if (yield* renewalDue(account)) return yield* Keys.Stale.make();
});

/**
 * Checks, in the caller's transaction, what can change about a wrapper while it waits: the newest
 * generation, which it locks, endorses it, and no newer card retired it. Answers the newest record.
 */
const verifyCurrent = Effect.fn("KeyStore.verifyCurrent")(function* (
  account: string,
  wrapper: Keys.Sealed,
) {
  const { statement } = wrapper;
  const newest = yield* lockNewest(account);

  if (Option.isNone(newest) || statement.endorsedGeneration !== newest.value.generation) {
    return yield* Keys.Stale.make();
  }

  // A device that resends a card after a lost answer, when another device replaced it since,
  // finds it retired. "statement" is what the app one release back knows.
  if (statement.kind === Wrapper.kindByte.code && (yield* isRetired(account, statement))) {
    return yield* Keys.Invalid.make({ reason: "statement" });
  }

  return newest.value;
});

/**
 * Whether the wrapper links a passkey the account no longer has, in the caller's transaction, which
 * holds the account, so a removal came first or waits, and its renewal then drops the link.
 */
const linksRemoved = Effect.fn("KeyStore.linksRemoved")(function* (
  account: string,
  { kind, credentialId }: Wrapper.Statement,
) {
  const sql = yield* SqlClient.SqlClient;

  if (kind !== Wrapper.kindByte.prf) return false;

  const [passkey] = yield* sql`
    select 1 from auth_passkey where "userId" = ${account} and "credentialID" = ${credentialId}
  `;

  return passkey === undefined;
});

/** Checks a new wrapper for the newest generation, which it locks, in the caller's transaction. */
const verify = Effect.fn("KeyStore.verify")(function* (account: string, wrapper: Keys.Sealed) {
  const { statement } = wrapper;
  const newest = yield* verifyCurrent(account, wrapper);

  if (!(yield* isStatement(account, statement, newest))) {
    return yield* Keys.Invalid.make({ reason: "statement" });
  }

  if (!isSeal(account, wrapper, newest.generation)) {
    return yield* Keys.Invalid.make({ reason: "seal" });
  }

  if (statement.kind === Wrapper.kindByte.prf) {
    // Counted as `Keys.state` lists them, so a device that sees room for one more gets it.
    const count = (yield* listed(account)).filter(
      ({ statement: other }) =>
        other.kind === statement.kind &&
        other.credentialId === statement.credentialId &&
        other.id !== statement.id,
    ).length;

    if (count >= Keys.wrappersPerPasskey) return yield* Keys.Invalid.make({ reason: "limit" });
  }
});

/**
 * Makes a card the server holds the account's Notfallkarte, and answers the other sessions that
 * ended. Every other card retires, one that waits to be confirmed too, so the first one confirmed
 * wins. Its login replaces the old one's only when `replacing`.
 */
const makeTheCard = Effect.fn("KeyStore.makeTheCard")(function* (
  account: string,
  session: string,
  statement: Wrapper.Statement,
  login: Option.Option<string>,
  replacing: boolean,
) {
  const sql = yield* SqlClient.SqlClient;

  // The student has the card a restore cost them back, so nothing asks for it again.
  yield* sql`update key_resent set dropped_card = false where account_id = ${account}`;
  const ended = replacing ? yield* replaceLogin(account, session, login) : [];

  // Whoever found the old card, or held a session it ended, may hold the root key, so a renewal is
  // due, as after a removal. A first card renews nothing.
  if ((yield* retireOtherCards(account, statement)) || ended.length > 0) {
    yield* removed(
      account,
      ended.map((each) => each.hash),
      session,
    );
  }

  yield* sql`
    update key_wrapper set unconfirmed_login = null
    where account_id = ${account} and id = ${statement.id}
  `;

  return ended.map((each) => each.id);
});

/** Stores a checked wrapper, and answers the other sessions a new card ended (`makeTheCard`). */
const store = Effect.fn("KeyStore.store")(function* (
  account: string,
  session: string,
  wrapper: Keys.Sealed,
  login: Option.Option<string>,
  replacing: boolean,
) {
  yield* insertWrapper(account, wrapper, session);

  if (wrapper.statement.kind !== Wrapper.kindByte.code) return [];

  return yield* makeTheCard(account, session, wrapper.statement, login, replacing);
});

/**
 * Whether no card of the account counts yet: it holds no confirmed one, and no card login but
 * `login` and those of the cards that wait. A login alone may be a card a restore brought back.
 */
const noneCounts = Effect.fn("KeyStore.noneCounts")(function* (account: string, login: string) {
  const sql = yield* SqlClient.SqlClient;

  const [counting] = yield* sql`
    select 1 from key_wrapper
    where account_id = ${account} and kind = ${Wrapper.kindByte.code}
      and unconfirmed_login is null
    union all
    select 1 from auth_account a
    where a."userId" = ${account} and a."providerId" = ${CardLogins.provider}
      and a."accountId" <> ${login}
      and not exists (
        select 1 from key_wrapper w
        where w.account_id = ${account} and w.unconfirmed_login = a."accountId"
      )
    limit 1
  `;

  return counting === undefined;
});

/**
 * Adds a wrapper at the newest generation, and answers the other sessions a new card ended. A
 * passkey or Notfallkarte needs the session to be at most `Keys.freshSignInMinutes` old, so a thief
 * with an unlocked phone can't quietly add one. A card counts at once here and makes the old one
 * useless: one the student typed, or one from an app that confirms none (`newCard`).
 */
export const addWrapper = Effect.fn("KeyStore.addWrapper")(function* (
  account: string,
  session: string,
  wrapper: Keys.Sealed,
  login: Option.Option<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const isCard = wrapper.statement.kind === Wrapper.kindByte.code;

      // A card that signs in replaces the account's card login, so it takes the logins for update
      // up front, before it asks whether it does: an address may come or go until then.
      yield* admit(account, session, wrapper, isCard ? "update" : "share");
      yield* verify(account, wrapper);
      const replacing = isCard && (yield* CardLogins.signsIn(account));

      // An older build's wrapper from an empty PRF output, whose seal the server opens: taken, and
      // not kept, so `listed` never hides one that `Keys.wrappersPerPasskey` doesn't count.
      if (yield* Wrapper.fromEmptyPrf(wrapper.statement)) return [];

      // A device may still hold the output of a passkey another one removed. Taken and not kept too,
      // as a refusal would stop the app one release back at every start.
      if (yield* linksRemoved(account, wrapper.statement)) return [];

      return yield* store(account, session, wrapper, login, replacing);
    }),
  );
});

/** What the app says about a new card. */
export interface NewCard {
  /** It says later that the student has the card (`confirmCard`). The app one release back doesn't. */
  readonly confirms?: boolean | undefined;
  /**
   * The card shall sign in from now on, as before the account's address goes. Only a staged card gets
   * its login (`confirmCard`), so it is staged whatever else holds.
   */
  readonly signsIn?: boolean | undefined;
}

/**
 * "Notfallkarte erstellen" (`Keys.newCard`). A card the app `confirms` opens the notebook beside the
 * others and counts from `confirmCard` on (ADR 0055). One that takes over a card's sign-in, or shall
 * sign in from now on (`signsIn`), opens and retires nothing until then: it is staged for the
 * session, in place of an earlier one (ADR 0035).
 */
export const newCard = Effect.fn("KeyStore.newCard")(function* (
  account: string,
  session: string,
  wrapper: Keys.Sealed,
  login: string,
  { confirms = false, signsIn = false }: NewCard = {},
) {
  const sql = yield* SqlClient.SqlClient;

  if (wrapper.statement.kind !== Wrapper.kindByte.code) {
    return yield* Keys.Invalid.make({ reason: "statement" });
  }

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* admit(account, session, wrapper, "share");
      yield* verify(account, wrapper);

      const digest = yield* CardLogins.digest(login);
      const takesOver = yield* CardLogins.signsIn(account);

      if (!signsIn && !takesOver && !confirms) {
        yield* store(account, session, wrapper, Option.none(), false);
        // One the session staged before waits for no read-back any more, or renewals would go on
        // sealing to it.
        yield* sql`delete from pending_card where session_id = ${session}`;

        return "added" as const;
      }

      if (!signsIn && confirms && (!takesOver || (yield* noneCounts(account, digest)))) {
        // Another account's card login can't become this one's.
        if (takesOver && !(yield* CardLogins.add(account, digest))) {
          return yield* Keys.Invalid.make({ reason: "statement" });
        }

        yield* insertWrapper(account, wrapper, session, digest);
        yield* sql`delete from pending_card where session_id = ${session}`;

        return "added" as const;
      }

      // Another account's card login can't become this one's (`CardLogins.replace`).
      const [taken] = yield* sql`
        select 1 from auth_account
        where "providerId" = ${CardLogins.provider} and "accountId" = ${digest}
          and "userId" <> ${account}
      `;

      if (taken !== undefined) return yield* Keys.Invalid.make({ reason: "statement" });

      yield* sql`
        insert into pending_card (session_id, login, statement, seal)
        values (${session}, ${digest}, ${yield* statementText(wrapper.statement)},
          ${yield* sealText(wrapper.seal)})
        on conflict (session_id) do update
          set login = excluded.login, statement = excluded.statement, seal = excluded.seal,
            created_at = now()
      `;

      return "staged" as const;
    }),
  );
});

/**
 * The student has the card with this login (`Keys.confirmCard`): one the session staged, or one that
 * waits in `key_wrapper`. It becomes the account's only card, sealed as it was made or as a renewal
 * since left it (`rotate`). A staged card needs no fresh sign-in again, because staging it checked
 * one. A resend after a lost answer changes nothing again.
 */
export const confirmCard = Effect.fn("KeyStore.confirmCard")(function* (
  account: string,
  session: string,
  login: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* CardLogins.digest(login);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // A confirmation of another session can't end this one between, nor a sign-out.
      yield* holdCaller(account, session, "update");

      const [staged] = yield* sql<{
        readonly statement: typeof statementJson.Encoded;
        readonly seal: typeof sealJson.Encoded;
      }>`
        select statement, seal from pending_card where session_id = ${session} and login = ${digest}
      `;

      if (staged === undefined) {
        const waiting = (yield* unconfirmedCards(account)).find((card) => card.login === digest);

        if (waiting !== undefined) {
          // Confirming retires the older card, and a renewal that has a card to go to leaves the
          // passkeys out. An account's first way in takes nothing away, so it may count later.
          const { card, passkey, untilRenewal } = yield* openedBy(account);
          const own = waiting.session === session;
          const first = !card && !passkey && !untilRenewal;

          if (!(own && first) && !(yield* FreshSignIn.isFresh(account, session))) {
            return yield* Keys.NotFresh.make();
          }

          return yield* makeTheCard(
            account,
            session,
            yield* decodeStatement(waiting.statement),
            Option.some(login),
            yield* CardLogins.signsIn(account),
          );
        }

        const [held] = yield* sql`
          select 1 from auth_account
          where "providerId" = ${CardLogins.provider} and "accountId" = ${digest}
            and "userId" = ${account}
        `;

        if (held !== undefined) return [];

        return yield* Keys.Invalid.make({ reason: "unstaged" });
      }

      const wrapper = Keys.Sealed.make({
        statement: yield* decodeStatement(staged.statement),
        seal: yield* decodeSeal(staged.seal),
      });

      // The staging checked it as a new wrapper (`verify`), and a renewal since as a kept one. One a
      // renewal by an older server left under an older generation doesn't wait any more, so the
      // device stages it again within a fresh sign-in.
      yield* verifyCurrent(account, wrapper).pipe(
        Effect.catchTags({
          "Keys.Stale": () => Effect.fail(Keys.Invalid.make({ reason: "unstaged" })),
        }),
      );
      const ended = yield* store(account, session, wrapper, Option.some(login), true);
      yield* sql`delete from pending_card where session_id = ${session}`;

      return ended;
    }),
  );
});

/** How many months the server keeps a seal fetch, as the privacy notice promises. */
export const fetchMonths = 12;

/**
 * Deletes the seal fetches recorded more than `fetchMonths` before `now`. The daily limit counts only the last 24 hours of them.
 */
export const sweepFetches = Effect.fn("KeyStore.sweepFetches")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const before = DateTime.toDateUtc(DateTime.subtract(now, { months: fetchMonths }));

  yield* sql`delete from recovery_event where at < ${before}`;
});

/**
 * Checks every passkey wrapper against the public key an empty PRF output derives for its account.
 * The server can open every seal to a match. `listed` leaves a match out, so the account's next
 * key renewal deletes it and seals it nothing. It only reads.
 */
export const scanEmptyPrf = Effect.fn("KeyStore.scanEmptyPrf")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly accountId: string;
    readonly statement: typeof statementJson.Encoded;
  }>`
    select account_id as "accountId", statement from key_wrapper
    where kind = ${Wrapper.kindByte.prf} order by account_id, id
  `;

  const matching = yield* Effect.filter(rows, (row) =>
    Effect.flatMap(decodeStatement(row.statement), Wrapper.fromEmptyPrf),
  );

  const accountsOf = (of: ReadonlyArray<{ readonly accountId: string }>) => [
    ...new Set(of.map(({ accountId }) => accountId)),
  ];

  return {
    wrappers: rows.length,
    accounts: accountsOf(rows).length,
    matchingWrappers: matching.length,
    matchingAccounts: accountsOf(matching),
  };
});

/**
 * The seals of the newest generation for one unlock method, with the whole chain to check them
 * against. A fetch that finds a seal writes a `recovery_event` in the same transaction, and the
 * account gets `Keys.fetchesPerDay` of those in 24 hours, counted since `session` signed in: what
 * another session fetched before that can't keep a student's new device out.
 */
export const fetchSeals = Effect.fn("KeyStore.fetchSeals")(function* (
  account: string,
  session: string,
  method: Keys.Method,
) {
  const sql = yield* SqlClient.SqlClient;
  const kind = methodKind[method._tag];
  const credential = method._tag === "Passkey" ? method.credentialId : "";

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const isCard = kind === "code";

      // For update, so no card is made between its note and its seal.
      yield* holdCaller(account, session, isCard ? "update" : "share");

      const newest = yield* lockNewest(account);

      if (Option.isNone(newest)) return Keys.Seals.make({ records: [], wrappers: [] });

      const [{ count } = { count: 0 }] = yield* sql<{ readonly count: number }>`
        select count(*)::int as count from recovery_event
        where account_id = ${account} and kind = 'sealsFetched'
          and at > now() - interval '24 hours'
          and at > (select "createdAt" from auth_session where id = ${session})
      `;

      if (count >= Keys.fetchesPerDay) return yield* Keys.TooManyAttempts.make();

      const rows = yield* sql<{
        readonly statement: typeof statementJson.Encoded;
        readonly seal: typeof sealJson.Encoded;
      }>`
        select w.statement, s.seal
        from key_wrapper w
        join key_wrapper_seal s on s.account_id = w.account_id and s.wrapper_id = w.id
          and s.generation = ${newest.value.generation}
        where w.account_id = ${account} and w.kind = ${Wrapper.kindByte[kind]}
          and w.credential_id = ${credential}
        order by w.created_at, w.id
      `;

      if (isCard) yield* CardLogins.opening(account);

      if (rows.length > 0) {
        yield* sql`
          insert into recovery_event (account_id, kind, method, credential_id)
          values (${account}, 'sealsFetched', ${kind}, ${kind === "prf" ? credential : null})
        `;
      }

      return Keys.Seals.make({
        records: yield* records(account),
        wrappers: yield* Effect.forEach(
          rows,
          (row) =>
            Effect.gen(function* () {
              return Keys.Sealed.make({
                statement: yield* decodeStatement(row.statement),
                seal: yield* decodeSeal(row.seal),
              });
            }),
          { concurrency: 1 },
        ),
      });
    }),
  );
});

/** Whether `next` is the generation after `newest`, self-signed and linked from it. */
const isNextRecord = Effect.fn("KeyStore.isNextRecord")(function* (
  account: string,
  next: AccountKey.Record,
  newest: AccountKey.Record,
) {
  if (next.accountId !== account || next.reset) return false;

  return yield* AccountKey.verify(next, newest).pipe(
    Effect.catchTags({
      "E2ee.Malformed": () => Effect.succeed(false),
      "E2ee.Unsupported": () => Effect.succeed(false),
    }),
  );
});

/** Whether `next` is `stored` with only its endorsement renewed, by the generation of `record`. */
const isReendorsed = (
  stored: Wrapper.Statement,
  next: Wrapper.Statement,
  record: AccountKey.Record,
) =>
  next.format === stored.format &&
  next.suite === stored.suite &&
  next.accountId === stored.accountId &&
  next.id === stored.id &&
  next.kind === stored.kind &&
  next.place === stored.place &&
  next.credentialId === stored.credentialId &&
  sameBytes(next.publicKey, stored.publicKey) &&
  next.anchorGeneration === stored.anchorGeneration &&
  (next.anchor === undefined
    ? stored.anchor === undefined
    : stored.anchor !== undefined && sameBytes(next.anchor, stored.anchor)) &&
  next.endorsedGeneration === record.generation;

/** Checks that `wrapper` is `before` endorsed again by the next generation `record` and sealed to. */
const checkRenewed = Effect.fn("KeyStore.checkRenewed")(function* (
  account: string,
  before: Wrapper.Statement | undefined,
  wrapper: Keys.Sealed,
  record: AccountKey.Record,
) {
  const reendorsed =
    before !== undefined &&
    isReendorsed(before, wrapper.statement, record) &&
    (yield* Wrapper.verify(wrapper.statement, record).pipe(
      Effect.catchTags({
        "E2ee.Malformed": () => Effect.succeed(false),
        "E2ee.Unsupported": () => Effect.succeed(false),
      }),
    ));

  if (!reendorsed) return yield* Keys.Invalid.make({ reason: "statement" });

  if (!isSeal(account, wrapper, record.generation)) {
    return yield* Keys.Invalid.make({ reason: "seal" });
  }
});

/** The listed wrappers a renewal `carries` that the newest generation endorses: those it keeps. */
const endorsed = Effect.fn("KeyStore.endorsed")(function* (
  account: string,
  newest: AccountKey.Record,
) {
  const kept = new Map<string, { statement: Wrapper.Statement; confirmed: boolean }>();

  const carried = (yield* listed(account)).filter((each) => carries(each.statement));

  for (const { statement, confirmed } of carried) {
    const valid = yield* Wrapper.verify(statement, newest).pipe(
      Effect.catchTags({
        "E2ee.Malformed": () => Effect.succeed(false),
        "E2ee.Unsupported": () => Effect.succeed(false),
      }),
    );

    if (valid) kept.set(statement.id, { statement, confirmed });
  }

  return kept;
});

/**
 * Whether a device sent the account's renewals again since the server started on a restored
 * backup, as in `resend`. Then its renewal due needs a basis, which an old client doesn't send.
 */
const resentHere = Effect.fn("KeyStore.resentHere")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql`
    select 1 from key_resent where account_id = ${account} and epoch = ${yield* SyncEpoch.current}
  `;

  return row !== undefined;
});

/**
 * The restored backup the server started on in the last 35 days, if any, with the last moment the
 * backup holds where `prepare` found one (`SyncEpoch.start`).
 */
const recentRestore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const epoch = yield* SyncEpoch.current;

  const [row] = yield* sql<{ readonly dataUntil: Date | null }>`
    select now.data_until as "dataUntil" from restore_start now
    where now.epoch = ${epoch} and now.started_at > now() - make_interval(days => ${keptDays})
      and exists (
        select 1 from restore_start before
        where before.epoch <> now.epoch and before.started_at < now.started_at
      )
  `;

  return Option.map(Option.fromUndefinedOr(row), ({ dataUntil }) => ({
    dataUntil: Option.map(Option.fromNullOr(dataUntil), DateTime.fromDateUnsafe),
  }));
});

/**
 * Whether the server started on a restored backup in the last 35 days. A renewal due then would
 * seal to a device the restore signed in again, so it waits for the student's review of the ways in
 * (`WaysIn.remove`). A re-send lifts nothing: the removed phone may send an older one.
 */
export const quarantined = Effect.map(recentRestore, Option.isSome).pipe(
  Effect.withSpan("KeyStore.quarantined"),
);

/**
 * Whether each of `boxes` has one basis, at its space's current epoch in `spaces`, and the server
 * lists the account's box there that the basis names. Otherwise its keys of those epochs aren't the
 * device's (M5.35).
 */
const listsBasis = Effect.fn("KeyStore.listsBasis")(function* (
  account: string,
  spaces: ReadonlyMap<string, number>,
  boxes: ReadonlyArray<SpaceKey.KeyBox>,
  basis: ReadonlyArray<Keys.Basis>,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const box of boxes) {
    const [named, ...more] = basis.filter((each) => each.space === box.space);

    if (named === undefined || more.length > 0 || spaces.get(box.space) !== named.epoch) {
      return false;
    }

    const [row] = yield* sql<{ readonly signature: string | null }>`
      select data ->> 'signature' as signature from sync_row
      where space_id = ${named.space} and tbl = ${Protocol.keyBoxTable}
        and data ->> 'recipient' = ${account} and (data ->> 'keyEpoch')::int = ${named.epoch}
    `;

    if (row?.signature !== named.signature) return false;
  }

  return true;
});

/**
 * What a renewal keeps of the links it `sent` for the passkey at hand: those of passkeys the account
 * has, and only from a fresh sign-in, as any new link needs, that came after the renewal's reason or
 * was it (`signedInSinceDue`). It leaves the others out rather than fail, so a sign-in that got too
 * old meanwhile holds up no renewal.
 */
const newLinks = Effect.fn("KeyStore.newLinks")(function* (
  account: string,
  session: string,
  sent: ReadonlyArray<Keys.Sealed>,
  record: AccountKey.Record,
) {
  const links: Array<Keys.Sealed> = [];

  if (
    sent.length === 0 ||
    !(yield* FreshSignIn.isFresh(account, session)) ||
    !(yield* signedInSinceDue(account, session))
  ) {
    return links;
  }

  if (sent.length > Keys.wrappersPerPasskey) return yield* Keys.Invalid.make({ reason: "limit" });

  for (const link of sent) {
    const { statement } = link;

    if (carries(statement) || !(yield* isStatement(account, statement, record))) {
      return yield* Keys.Invalid.make({ reason: "statement" });
    }

    if (!isSeal(account, link, record.generation)) {
      return yield* Keys.Invalid.make({ reason: "seal" });
    }

    if (yield* linksRemoved(account, statement)) continue;

    if (!(yield* Wrapper.fromEmptyPrf(statement))) links.push(link);
  }

  return links;
});

/**
 * Renews the root key once a removal made that due, in the caller's transaction after it holds the
 * account for update, locking the sealed spaces before the newest key as a `Seal` does. Keeps the
 * `endorsed` wrappers and the staged cards sealed to, adds the `newLinks`, deletes the rest and older
 * seals, and opens each sealed space's next key epoch (`Rekey`).
 */
export const renew = Effect.fn("KeyStore.renew")(function* (
  account: string,
  session: string,
  sent: Keys.Rotation,
  /** What the removal that renews ended itself, beside the sessions whose end made it due. */
  ended: Keys.Ended,
) {
  const sql = yield* SqlClient.SqlClient;

  // The app one release back seals a removal to passkey links too, which no renewal carries.
  const rotation = Keys.Rotation.make({
    ...Struct.omit(sent, ["wrappers", "links"]),
    wrappers: sent.wrappers.filter(({ statement }) => carries(statement)),
  });

  const { record } = rotation;

  // Not due, as when another device renewed first.
  if (!(yield* renewalDue(account))) return yield* Keys.Stale.make();

  const { epochs: spaces } = yield* Rekey.lock(account);
  const newest = yield* lockNewest(account);

  if (Option.isNone(newest) || record.generation !== newest.value.generation + 1) {
    return yield* Keys.Stale.make();
  }

  // A renewal due after a re-send needs a basis: an old client's history may hold a key whose box
  // the restore took back, which would replace the key the server lists now.
  const basis =
    rotation.basis === undefined
      ? !(yield* resentHere(account))
      : yield* listsBasis(account, spaces, rotation.boxes, rotation.basis);

  if (!basis) return yield* Keys.Stale.make();

  if (!(yield* isNextRecord(account, record, newest.value))) {
    return yield* Keys.Invalid.make({ reason: "record" });
  }

  const stored = yield* endorsed(account, newest.value);
  const kept = rotation.wrappers.map((wrapper) => wrapper.statement.id);

  // The device read other wrappers than the server lists now.
  const covered =
    new Set(kept).size === kept.length &&
    kept.length === stored.size &&
    kept.every((id) => stored.has(id));

  if (!covered) return yield* Keys.Stale.make();

  const links = yield* newLinks(account, session, sent.links ?? [], record);

  // The new root key only the renewing device would hold. Nobody may have the code of a card that
  // waits, so it can't take the place of a passkey's link.
  if (
    links.length === 0 &&
    ![...stored.values()].some(({ confirmed }) => confirmed) &&
    (kept.length === 0 || (yield* openedBy(account)).untilRenewal)
  ) {
    return yield* Keys.Invalid.make({ reason: "statement" });
  }

  for (const wrapper of rotation.wrappers) {
    yield* checkRenewed(account, stored.get(wrapper.statement.id)?.statement, wrapper, record);
  }

  // A card that waits for its read-back gets the new key too, so it opens the account once it
  // counts. The release before sends no staged cards, and its renewal ends every staging: the
  // read-back answers `unstaged`, and the old card keeps working.
  const staged = yield* stagedCards(account);
  const generation = newest.value.generation;

  const waiting = staged.newest.filter((card) => card.statement.endorsedGeneration === generation);

  const sealed = rotation.staged ?? [];
  const cards = new Map(sealed.map((wrapper) => [wrapper.statement.id, wrapper]));

  // The device read other staged cards than wait now, as when one was staged since.
  if (
    rotation.staged !== undefined &&
    (cards.size !== sealed.length ||
      cards.size !== waiting.length ||
      !waiting.every((card) => cards.has(card.statement.id)))
  ) {
    return yield* Keys.Stale.make();
  }

  for (const card of waiting) {
    const wrapper = cards.get(card.statement.id);

    if (wrapper !== undefined) yield* checkRenewed(account, card.statement, wrapper, record);
  }

  yield* Rekey.open(account, spaces, rotation.boxes, record).pipe(
    Effect.catchTags({
      "Rekey.Stale": () => Effect.fail(Keys.Stale.make()),
      "Rekey.Forged": () => Effect.fail(Keys.Invalid.make({ reason: "box" })),
    }),
  );

  yield* sql`
    insert into account_key (account_id, generation, record)
    values (${account}, ${record.generation}, ${yield* recordText(record)})
  `;

  yield* noteLinks(account);
  yield* sql`
    delete from key_wrapper where account_id = ${account} and not (id = any(${kept}::text[]))
  `;

  for (const { statement, seal } of rotation.wrappers) {
    yield* sql`
      update key_wrapper set statement = ${yield* statementText(statement)}
      where account_id = ${account} and id = ${statement.id}
    `;

    yield* sql`
      insert into key_wrapper_seal (account_id, wrapper_id, generation, seal)
      values (${account}, ${statement.id}, ${seal.generation}, ${yield* sealText(seal)})
    `;
  }

  yield* sql`
    delete from key_wrapper_seal
    where account_id = ${account} and generation < ${record.generation}
  `;

  for (const link of links) yield* insertWrapper(account, link, session);

  // Every other staging stops waiting: one under an older key, an older staging of the same
  // card, and every one of a renewal by the release before.
  for (const card of staged.all) {
    const wrapper = waiting.includes(card) ? cards.get(card.statement.id) : undefined;

    if (wrapper === undefined) {
      yield* sql`delete from pending_card where session_id = ${card.session}`;
    } else {
      yield* sql`
        update pending_card set statement = ${yield* statementText(wrapper.statement)},
          seal = ${yield* sealText(wrapper.seal)}
        where session_id = ${card.session}
      `;
    }
  }

  const [due] = yield* sql<{ readonly ended: ReadonlyArray<string> }>`
    delete from key_renewal where account_id = ${account} returning ended_sessions as ended
  `;

  const sessions = [...new Set([...(due?.ended ?? []), ...ended.sessions])];

  const done = Keys.Ended.make(
    ended.card === undefined
      ? { sessions, passkeys: ended.passkeys }
      : { sessions, passkeys: ended.passkeys, card: ended.card },
  );

  const receipt = yield* (yield* Receipts.Service).sign({ rotation, ended: done });
  const taken = Keys.Kept.make({ rotation, ended: done, receipt });

  yield* sql`
    insert into key_operation (account_id, generation, kept)
    values (${account}, ${record.generation}, ${yield* keptText(taken)})
    on conflict (account_id, generation) do update set kept = excluded.kept, created_at = now()
  `;

  return taken;
});

/**
 * `renew` after a removal by another device (`Keys.rotateKept`), holding the account and the
 * caller's session. In the 35 days after a restore the server takes none (`quarantined`).
 */
export const rotateKept = Effect.fn("KeyStore.rotateKept")(function* (
  account: string,
  session: string,
  rotation: Keys.Rotation,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // A request a removal overtook carries a session that ended.
      yield* holdCaller(account, session, "update");

      // A demo account's root key is derived from the server's seed, and stays.
      if (yield* DemoAccounts.isDemo(account)) {
        return yield* Keys.Invalid.make({ reason: "record" });
      }

      // Whatever the sign-in's age: a student who signs in for another reason saw no ways in.
      if (yield* quarantined) return yield* Keys.NotFresh.make();

      // The device read `renewalWaitsUntil`. The app one release back tries again until it is over.
      if (Option.isSome(yield* renewalWaitsUntil(account, session))) {
        return yield* Keys.Stale.make();
      }

      return yield* renew(
        account,
        session,
        rotation,
        Keys.Ended.make({ sessions: [], passkeys: [] }),
      );
    }),
  );
});

/** `rotateKept` for `Keys.rotate`, whose errors have no `NotFresh`: it answers `Stale` there. */
export const rotate = (account: string, session: string, rotation: Keys.Rotation) =>
  rotateKept(account, session, rotation).pipe(
    Effect.catchTags({ "Keys.NotFresh": () => Effect.fail(Keys.Stale.make()) }),
  );

/**
 * The newest seal of the device wrapper bound to `session`, with the chain, so a device behind a
 * renewal picks up the new root key (`Keys.ownSeal`). None for a device whose wrapper isn't bound
 * to the session asking.
 */
export const ownSeal = Effect.fn("KeyStore.ownSeal")(function* (account: string, session: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (!(yield* AccountLock.hold(account, "share"))) return yield* Keys.SignedOut.make();

      const [row] = yield* sql<{ readonly seal: typeof sealJson.Encoded }>`
        select s.seal from key_wrapper w
        join key_wrapper_seal s on s.account_id = w.account_id and s.wrapper_id = w.id
        where w.account_id = ${account} and w.kind = ${Wrapper.kindByte.device}
          and w.created_by_session = ${session}
        order by s.generation desc
        limit 1
      `;

      if (row === undefined) return Option.none<Keys.OwnSeal>();

      const kept = yield* sql<{ readonly kept: typeof keptJson.Encoded }>`
        select kept from key_operation
        where account_id = ${account} and created_at > now() - make_interval(days => ${keptDays})
        order by generation
      `;

      return Option.some(
        Keys.OwnSeal.make({
          seal: yield* decodeSeal(row.seal),
          records: yield* records(account),
          kept: yield* Effect.forEach(kept, (each) => decodeKept(each.kept), { concurrency: 1 }),
        }),
      );
    }),
  );
});

/**
 * What the server makes of a renewal a device sends again, in the caller's transaction once it holds
 * the account: the same record at its generation is `applied` already, another one a `fork`; one
 * that doesn't follow the newest is `stale`. Locks the sealed spaces and those its boxes are for
 * before the newest record, as `renew` does, and answers them for `replay`.
 */
export const judge = Effect.fn("KeyStore.judge")(function* (account: string, kept: Keys.Kept) {
  const sql = yield* SqlClient.SqlClient;
  const { boxes, record } = kept.rotation;

  const spaces = yield* Rekey.lock(
    account,
    boxes.map((box) => box.space),
  );

  const newest = yield* lockNewest(account);

  const [held] = yield* sql<{ readonly record: typeof recordJson.Encoded }>`
    select record from account_key where account_id = ${account} and generation = ${record.generation}
  `;

  if (held !== undefined) {
    return sameRecord(yield* decodeRecord(held.record), record)
      ? ({ verdict: "applied" } as const)
      : ({ verdict: "fork" } as const);
  }

  if (
    Option.isNone(newest) ||
    record.generation !== newest.value.generation + 1 ||
    !(yield* isNextRecord(account, record, newest.value))
  ) {
    return { verdict: "stale" } as const;
  }

  return { verdict: "next", spaces, newest: newest.value } as const;
});

/**
 * Puts back a renewal a restore took back, in the caller's transaction after `judge` said `next`
 * and its removals went again: its record, the wrappers it kept that the server still lists, its
 * stagings, and each box whose basis the server lists or whose space lost every key epoch. A sealed
 * space left without a box makes a renewal due. Answers the wrappers it deleted.
 */
export const replay = Effect.fn("KeyStore.replay")(function* (
  account: string,
  kept: Keys.Kept,
  judged: {
    readonly spaces: Rekey.Locked;
    readonly newest: AccountKey.Record;
  },
  card: boolean,
  /** The session that sends it, whose device this may drop and which then adds it anew. */
  session: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { rotation } = kept;
  const { record } = rotation;

  yield* retireCards(account, card ? "all" : "none");
  const stored = yield* endorsed(account, judged.newest);

  // Exactly what the server took before, for a wrapper it still lists: a wrapper added since isn't
  // endorsed by this record, and the server can't tell the student's from one planted under the
  // older key.
  const keep = rotation.wrappers.filter((wrapper) => {
    const before = stored.get(wrapper.statement.id)?.statement;

    return before !== undefined && isReendorsed(before, wrapper.statement, record);
  });

  const keptIds = keep.map((wrapper) => wrapper.statement.id);

  yield* noteLinks(account);

  const dropped = yield* sql<{
    readonly id: string;
    readonly kind: number;
    readonly login: string | null;
  }>`
    delete from key_wrapper
    where account_id = ${account} and not (id = any(${keptIds}::text[]))
    returning id, kind, unconfirmed_login as login
  `;

  // A card nobody confirmed goes with its login, or that alone would count as the account's card.
  yield* sql`
    delete from auth_account
    where "userId" = ${account} and "providerId" = ${CardLogins.provider}
      and "accountId" = any(${dropped.flatMap(({ login }) => (login === null ? [] : [login]))}::text[])
  `;

  yield* sql`
    insert into account_key (account_id, generation, record)
    values (${account}, ${record.generation}, ${yield* recordText(record)})
  `;

  for (const { statement, seal } of keep) {
    yield* sql`
      update key_wrapper set statement = ${yield* statementText(statement)}
      where account_id = ${account} and id = ${statement.id}
    `;

    yield* sql`
      insert into key_wrapper_seal (account_id, wrapper_id, generation, seal)
      values (${account}, ${statement.id}, ${seal.generation}, ${yield* sealText(seal)})
    `;
  }

  yield* sql`
    delete from key_wrapper_seal where account_id = ${account} and generation < ${record.generation}
  `;

  const carried = new Map(
    (rotation.staged ?? []).map((wrapper) => [wrapper.statement.id, wrapper]),
  );

  for (const staging of (yield* stagedCards(account)).all) {
    const wrapper = carried.get(staging.statement.id);

    if (wrapper === undefined) {
      yield* sql`delete from pending_card where session_id = ${staging.session}`;
    } else {
      yield* sql`
        update pending_card set statement = ${yield* statementText(wrapper.statement)},
          seal = ${yield* sealText(wrapper.seal)}
        where session_id = ${staging.session}
      `;
    }
  }

  // A box opens its space's next epoch only where the server lists the box its history came from:
  // elsewhere the epochs up to it may hold other keys now. A space without any epoch, as after a
  // restore to before its first entry, holds no other key, so the box opens the epoch it is for.
  const { epochs, unopened } = judged.spaces;
  const opening = new Map<string, number>();
  const boxes: Array<SpaceKey.KeyBox> = [];

  for (const box of rotation.boxes) {
    const epoch = epochs.get(box.space);
    const basis = rotation.basis ?? [];

    if (unopened.has(box.space)) {
      opening.set(box.space, box.keyEpoch - 1);
      boxes.push(box);
    } else if (epoch !== undefined && (yield* listsBasis(account, epochs, [box], basis))) {
      opening.set(box.space, epoch);
      boxes.push(box);
    }
  }

  // `Rekey.open` takes the boxes all or none: a space whose members changed since leaves every box
  // of this re-send unopened, and a renewal due, as a basis that doesn't match does.
  const opened =
    boxes.length > 0 &&
    (yield* Rekey.open(account, opening, boxes, record).pipe(
      Effect.as(true),
      Effect.catchTags({
        "Rekey.Stale": () => Effect.succeed(false),
        "Rekey.Forged": () => Effect.fail(Keys.Invalid.make({ reason: "box" })),
      }),
    ));

  // A renewal the backup had due that this one answered is done: it ended every session the due
  // row names. One a removal in the restored time made due stays.
  yield* sql`
    delete from key_renewal
    where account_id = ${account} and cardinality(ended_sessions) > 0
      and ended_sessions <@ ${kept.ended.sessions}::text[]
  `;

  const left = [...epochs.keys()].some((space) => !opening.has(space));

  if ((boxes.length > 0 && !opened) || left) {
    yield* removed(account, kept.ended.sessions, session);
  }

  const droppedCode = dropped.some(
    ({ kind, login }) => kind === Wrapper.kindByte.code && login === null,
  );

  const awaited = yield* epochsText(
    Object.fromEntries(rotation.boxes.map((box) => [box.space, box.keyEpoch])),
  );

  // A later renewal may name a lower epoch, as one made on the restored chain before a second restore.
  yield* sql`
    insert into key_resent (account_id, epoch, dropped_card, awaited_epochs)
    values (${account}, ${yield* SyncEpoch.current}, ${droppedCode}, ${awaited}::jsonb)
    on conflict (account_id, epoch) do update
      set dropped_card = key_resent.dropped_card or excluded.dropped_card,
        awaited_epochs = (
          select coalesce(jsonb_object_agg(space, epoch), '{}') from (
            select key as space, max(value::int) as epoch from (
              select * from jsonb_each(key_resent.awaited_epochs)
              union all select * from jsonb_each(excluded.awaited_epochs)
            ) noted
            group by key
          ) newest
        )
  `;

  yield* sql`
    insert into key_operation (account_id, generation, kept)
    values (${account}, ${record.generation}, ${yield* keptText(kept)})
    on conflict (account_id, generation) do update set kept = excluded.kept, created_at = now()
  `;

  return dropped.map((wrapper) => wrapper.id);
});

/**
 * Deletes the renewals no device gets any more at `now`, `keptDays` after the server took them, and
 * the awaited epochs whose space reached them or is gone: a deleted notebook's id never comes back.
 * Answers how many renewals went, and how many accounts' epochs.
 */
export const forgetKept = Effect.fn("KeyStore.forgetKept")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;

  const operations = yield* sql`
    delete from key_operation
    where created_at <= ${DateTime.toDate(now)}::timestamptz - make_interval(days => ${keptDays})
    returning 1
  `;

  // Both subqueries read the row as the update locks it, so an epoch a re-send adds meanwhile stays.
  const reached = yield* sql`
    update key_resent r set awaited_epochs = (
      select coalesce(jsonb_object_agg(awaited.key, awaited.value), '{}')
      from jsonb_each(r.awaited_epochs) as awaited join space s on s.id = awaited.key
      where s.key_epoch is null or s.key_epoch < awaited.value::int
    )
    where exists (
      select 1 from jsonb_each(r.awaited_epochs) as awaited
      left join space s on s.id = awaited.key
      where s.id is null or s.key_epoch >= awaited.value::int
    )
    returning 1
  `;

  const counts = { operations: operations.length, reached: reached.length };

  if (counts.operations + counts.reached > 0) {
    yield* Effect.logInfo("Deleted the kept key renewals past their retention").pipe(
      Effect.annotateLogs(counts),
    );
  }

  return counts;
});

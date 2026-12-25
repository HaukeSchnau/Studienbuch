/**
 * Zugangscodes, from the legacy server's `access/school-access.ts`. A sign-up carries a code's
 * reservation and spends a use under the code row's lock, an email sign-up at its confirmation, so
 * a code is never spent past its uses. Only SHA-256 digests are stored. Every path here takes its
 * locks in the order of `docs/internals/sign-up-locks.md`.
 */
import { Access as Api } from "@stu/api/Access";
import { School, Studienbuch } from "@stu/core";
import { SyncServer } from "@stu/sync/server";
import * as Arr from "effect/Array";
import * as ClusterCron from "effect/cluster/ClusterCron";
import * as Cron from "effect/Cron";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountLock } from "../account/AccountLock.ts";
import { Database } from "../infra/database/Database.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import type * as Statement from "effect/sql/Statement";
import { Access } from "./Access.ts";
import { Schools } from "./Schools.ts";

export * as AccessCodes from "./AccessCodes.ts";

/**
 * Long enough to sign up and confirm the address. A reservation holds no use meanwhile. A sign-up
 * nobody confirms stays at least this long (`Expiry`).
 */
export const reservationLifetime = Duration.hours(2);

/**
 * How many accounts one reservation may create. An email sign-up spends its use at confirmation,
 * long after the sign-up returns, so without a budget a reservation would allow any number of
 * sign-ups and mails. Three lets someone who mistyped their own address try twice more.
 */
export const signUpBudget = 3;

const encoder = new TextEncoder();

const digest = Effect.fn("AccessCodes.digest")(function* (secret: string) {
  const crypto = yield* Crypto.Crypto;

  return Hex.encode(yield* Effect.orDie(crypto.digest("SHA-256", encoder.encode(secret))));
});

const random = (bytes: number) =>
  Effect.flatMap(Crypto.Crypto, (crypto) => Effect.orDie(crypto.randomBytes(bytes)));

/** A new code: each random byte picks one of the 32 characters, an even 3 bits to spare. */
const generate = Effect.map(random(Api.length), (bytes) =>
  Api.format(Array.from(bytes, (byte) => Api.alphabet[byte & 31] ?? "").join("")),
);

const at = (date: DateTime.Utc) => DateTime.toDateUtc(date);

export interface Minting {
  readonly school: School.Id;
  readonly kind: Api.Kind;
  /**
   * How many accounts the code admits, such as a class's size and a margin. Every code has a
   * limit, because an account without an address costs no inbox (D97).
   */
  readonly maxUses: number;
  readonly expiresAt?: Option.Option<Date>;
}

/** Stores the code, or finds it stored, and answers its id. */
const store = Effect.fn("AccessCodes.store")(function* (minting: Minting, code: string) {
  const sql = yield* SqlClient.SqlClient;
  const secretHash = yield* digest(Api.canonical(code));

  yield* sql`
    insert into access_code (school_id, kind, secret_hash, max_uses, expires_at)
    values (
      ${minting.school}, ${minting.kind}, ${secretHash}, ${minting.maxUses},
      ${Option.getOrNull(minting.expiresAt ?? Option.none())}
    )
    on conflict (secret_hash) do nothing
  `;

  const [row] = yield* sql<{ readonly id: string }>`
    select id from access_code where secret_hash = ${secretHash}
  `;

  if (row === undefined) return yield* Effect.die("An access code vanished after its insert");

  return { id: row.id, code: Api.format(code) };
});

/** A new random code. Its plaintext exists only in the answer. */
export const mint = Effect.fn("AccessCodes.mint")(function* (minting: Minting) {
  return yield* store(minting, yield* generate);
});

/**
 * A code chosen in advance, such as the demo school's on development and preview servers, stored
 * once however often this runs.
 */
export const ensure = Effect.fn("AccessCodes.ensure")(function* (minting: Minting, code: string) {
  return yield* store(minting, code);
});

/**
 * A code's id, as `list` prints it. Its column is a UUID, and Postgres's log quotes any other text
 * it refuses there, so the console parses the id first: a code pasted in its place stays out.
 */
export const Id = Schema.String.check(Schema.isUUID(4));

export interface Listed {
  readonly id: string;
  readonly kind: string;
  readonly uses: number;
  readonly maxUses: number;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

/** The school's codes, newest first. Their plaintext is nowhere to list. */
export const list = Effect.fn("AccessCodes.list")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<Listed>`
    select id, kind, uses, max_uses as "maxUses",
      expires_at as "expiresAt", revoked_at as "revokedAt", created_at as "createdAt"
    from access_code where school_id = ${school} order by created_at desc, id
  `;
});

/** Ends the code for new reservations and for every reservation not yet spent. */
export const revoke = Effect.fn("AccessCodes.revoke")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = at(yield* DateTime.now);

  const revoked = yield* sql`
    update access_code set revoked_at = ${now} where id = ${id} and revoked_at is null returning 1
  `;

  return revoked.length > 0;
});

interface Locked {
  readonly id: string;
  readonly schoolId: string;
  readonly kind: Api.Kind;
  readonly maxUses: number;
  readonly uses: number;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  /** The school's exit is on record (`SchoolExit`), which ends its codes as a revocation does. */
  readonly exitRecorded: boolean;
}

/** Whether the school of the code `c` has an exit on record, in SQL. */
const exitRecorded = (sql: SqlClient.SqlClient) =>
  sql`exists (select 1 from school_exit e where e.school_id = c.school_id)`;

const open = (code: Locked, now: Date) =>
  code.revokedAt === null &&
  !code.exitRecorded &&
  (code.expiresAt === null || code.expiresAt > now);

const spent = (code: Locked) => code.uses >= code.maxUses;

/**
 * Answers a reservation's token with the school's name, for the sign-up that follows. A code that
 * is unknown, revoked, expired or spent to its limit, or of a school with an exit on record, is
 * unavailable. Redeeming holds no use, so
 * nobody blocks a code by redeeming it or signing up with it.
 */
export const reserve = Effect.fn("AccessCodes.reserve")(function* (typed: string) {
  const sql = yield* SqlClient.SqlClient;

  if (!Api.isCode(typed)) return yield* Api.CodeUnavailable.make();

  const secretHash = yield* digest(Api.canonical(typed));
  const token = Base64Url.encode(yield* random(32));
  const tokenHash = yield* digest(token);
  const now = yield* DateTime.now;
  const expiresAt = DateTime.addDuration(now, reservationLifetime);

  const [code] = yield* sql<Locked & { readonly schoolName: string | null }>`
    select c.id, c.school_id as "schoolId", c.kind, c.max_uses as "maxUses", c.uses,
      c.expires_at as "expiresAt", c.revoked_at as "revokedAt",
      ${exitRecorded(sql)} as "exitRecorded",
      (select r.data ->> 'name' from sync_row r
        where r.space_id = c.school_id and r.tbl = 'School' and r.id = c.school_id) as "schoolName"
    from access_code c where c.secret_hash = ${secretHash}
  `;

  if (code === undefined || !open(code, at(now)) || spent(code)) {
    return yield* Api.CodeUnavailable.make();
  }

  yield* sql`
    insert into access_reservation (code_id, token_hash, expires_at)
    values (${code.id}, ${tokenHash}, ${at(expiresAt)})
  `;

  // A lapsed reservation confirms nothing, so each redemption clears the passwords that sign-ups
  // with lapsed reservations chose, except in rows another transaction holds, which the next one
  // clears. On a quiet server they stay until the next redemption.
  yield* sql`
    update access_sign_up set password_hash = null
    where (account_id, reservation_id) in (
      select s.account_id, s.reservation_id
      from access_sign_up s join access_reservation r on r.id = s.reservation_id
      where s.password_hash is not null and r.expires_at <= ${at(now)}
      for update of s skip locked
    )
  `;

  return { token, schoolName: code.schoolName ?? "", kind: code.kind, expiresAt };
});

/** The code a reservation belongs to, with its use limit, whatever became of either since. */
export const codeOf = Effect.fn("AccessCodes.codeOf")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  const [code] = yield* sql<{ readonly id: string; readonly maxUses: number }>`
    select c.id, c.max_uses as "maxUses"
    from access_reservation r join access_code c on c.id = r.code_id
    where r.token_hash = ${yield* digest(token)}
  `;

  return Option.fromNullishOr(code);
});

/**
 * Charges one sign-up to the reservation, before Better Auth creates the account, and answers
 * whether the reservation allows it. Atomic, so parallel sign-ups can't all pass a check.
 */
export const claimSignUp = Effect.fn("AccessCodes.claimSignUp")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = at(yield* DateTime.now);

  const claimed = yield* sql`
    update access_reservation r set sign_ups = r.sign_ups + 1
    where r.token_hash = ${yield* digest(token)} and r.spent_at is null and r.expires_at > ${now}
      and r.sign_ups < ${signUpBudget}
      and exists (
        select 1 from access_code c
        where c.id = r.code_id and c.revoked_at is null and not ${exitRecorded(sql)}
          and (c.expires_at is null or c.expires_at > ${now})
          and c.uses < c.max_uses
      )
    returning 1
  `;

  return claimed.length > 0;
});

/** Gives a claimed sign-up back when Better Auth refused the request before making an account. */
export const releaseSignUp = Effect.fn("AccessCodes.releaseSignUp")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update access_reservation set sign_ups = sign_ups - 1
    where token_hash = ${yield* digest(token)} and sign_ups > 0
  `;
});

/**
 * Notes the reservation a sign-up for `email` carried, beside those of earlier sign-ups for that
 * address, with the hash of the password it chose. Signing up again with the same reservation
 * replaces that password, as the device holding the reservation then holds the new one. A
 * confirmed address keeps its school.
 */
export const rememberSignUp = Effect.fn("AccessCodes.rememberSignUp")(function* (
  token: string,
  email: string,
  passwordHash: Option.Option<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into access_sign_up (account_id, reservation_id, password_hash)
    select u.id, r.id, ${Option.getOrNull(passwordHash)} from access_reservation r, auth_user u
    where r.token_hash = ${yield* digest(token)} and lower(u.email) = lower(${email})
      and not u."emailVerified"
    on conflict (account_id, reservation_id) do update set password_hash = excluded.password_hash
  `;
});

/**
 * The hash of the password the sign-ups with `token` chose for the account, which the
 * confirmation that carries `token` must match. None when no sign-up with it kept one.
 */
export const signUpPassword = Effect.fn("AccessCodes.signUpPassword")(function* (
  account: string,
  token: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly passwordHash: string }>`
    select s.password_hash as "passwordHash"
    from access_sign_up s join access_reservation r on r.id = s.reservation_id
    where s.account_id = ${account} and r.token_hash = ${yield* digest(token)}
      and s.password_hash is not null
  `;

  return Option.map(Arr.head(rows), (row) => row.passwordHash);
});

/**
 * Locks the reservations the accounts' sign-ups carry, in id order, before the caller writes their
 * rows, and answers their ids.
 */
const holdSignUpsOf = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  accounts: ReadonlyArray<string>,
) {
  // A deletion holds them while it waits for its school's publish (`Deletion`).
  yield* Database.waitLonger;

  const held = yield* sql<{ readonly id: string }>`
    select id from access_reservation
    where id in (select reservation_id from access_sign_up where account_id in ${sql.in(accounts)})
    order by id
    for update
  `;

  return held.map(({ id }) => id);
});

/** Drops the passwords the account's sign-ups chose, so its confirmation sets the one typed. */
export const forgetSignUpPasswords = Effect.fn("AccessCodes.forgetSignUpPasswords")(function* (
  account: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const signedUp = yield* holdSignUpsOf(sql, [account]);

      if (signedUp.length === 0) return;

      yield* sql`
        update access_sign_up set password_hash = null
        where account_id = ${account} and reservation_id in ${sql.in(signedUp)}
      `;
    }),
  );
});

/** A reservation and its code, locked until the transaction ends. */
interface Held extends Locked {
  readonly reservation: string;
  readonly expires: Date;
  readonly spentAt: Date | null;
  readonly spentBy: string | null;
  readonly pendingAccount: string | null;
}

/**
 * Waits for any publish of the reservation's school, first in an admission's transaction: the
 * admission would wait for it later anyway, and so holds nothing others need meanwhile.
 */
const holdSchoolOf = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  which: Statement.Fragment,
) {
  const [code] = yield* sql<{ readonly schoolId: string }>`
    select c.school_id as "schoolId"
    from access_reservation r join access_code c on c.id = r.code_id
    where ${which}
  `;

  if (code !== undefined) yield* Schools.holdSpaces(School.Id.make(code.schoolId), "share");
});

/** `holdSchoolOf` for a card sign-up, before it takes the use in the same transaction. */
export const awaitPublish = Effect.fn("AccessCodes.awaitPublish")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* holdSchoolOf(sql, sql`r.token_hash = ${yield* digest(token)}`);
});

// New reservations of the code don't wait for the lock, which `for no key update` leaves free.
const lockHeld = (sql: SqlClient.SqlClient, which: Statement.Fragment) => sql<Held>`
  select r.id as reservation, r.expires_at as expires, r.spent_at as "spentAt",
    r.spent_by as "spentBy", r.pending_account as "pendingAccount", c.id,
    c.school_id as "schoolId", c.kind, c.max_uses as "maxUses", c.uses,
    c.expires_at as "expiresAt", c.revoked_at as "revokedAt",
    ${exitRecorded(sql)} as "exitRecorded"
  from access_reservation r join access_code c on c.id = r.code_id
  where ${which}
  for update of r for no key update of c
`;

const heldBy = (sql: SqlClient.SqlClient, token: string) =>
  Effect.flatMap(digest(token), (tokenHash) => lockHeld(sql, sql`r.token_hash = ${tokenHash}`));

/** Whether the reservation may spend a use, its lifetime aside: unspent, of an open code with one left. */
const unspent = (held: Held | undefined, now: Date): held is Held =>
  held !== undefined && held.spentAt === null && open(held, now) && !spent(held);

/** Whether the reservation may still spend a use: {@link unspent}, and unexpired. */
const available = (held: Held | undefined, now: Date): held is Held =>
  unspent(held, now) && held.expires > now;

/** Whether only its school's exit keeps the reservation from spending a use. */
const heldBack = (held: Held | undefined, now: Date): held is Held =>
  held !== undefined && held.exitRecorded && available({ ...held, exitRecorded: false }, now);

/**
 * Spends a use of the code and the reservation, in the caller's transaction, which holds both. A
 * spent reservation confirms no other sign-up, so the passwords they chose go.
 */
const spend = Effect.fn("AccessCodes.spend")(function* (
  held: Held,
  account: string | null,
  now: Date,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update access_code set uses = uses + 1 where id = ${held.id}`;
  yield* sql`
    update access_reservation set spent_at = ${now}, spent_by = ${account}
    where id = ${held.reservation}
  `;
  yield* sql`
    update access_sign_up set password_hash = null where reservation_id = ${held.reservation}
  `;
});

/**
 * Admits the account to the code's school, in the caller's transaction. Every sign-up admits
 * through here. A demo account, an account at another school, a school that went away or a choice
 * its rules refuse admits nothing, and the account stays as it is.
 */
const admitTo = Effect.fn("AccessCodes.admitTo")(function* (account: string, held: Held) {
  const refused = (reason: string) =>
    Effect.as(
      Effect.logWarning("A sign-up wasn't admitted", { reason }),
      Option.none<Access.Admission>(),
    );

  // Onboarding chooses the courses right after the first sign-in.
  return yield* Access.admit(account, School.Id.make(held.schoolId), Option.none()).pipe(
    Effect.asSome,
    Effect.catchTags({
      "Access.UnknownSchool": (error) => refused(error._tag),
      "Access.DemoAccount": (error) => refused(error._tag),
      "Access.OtherSchool": (error) => refused(error._tag),
      "Enrollment.UnknownTerm": (error) => refused(error._tag),
      "Enrollment.TermEnded": (error) => refused(error._tag),
      "Enrollment.ClassRequired": (error) => refused(error._tag),
      "Enrollment.CourseNotOffered": (error) => refused(error._tag),
      "Enrollment.TwoInOneGroup": (error) => refused(error._tag),
      "Enrollment.InvalidId": (error) => refused(error._tag),
    }),
  );
});

/**
 * Deletes the confirmed account's sign-ups, whose reservations `signedUp` the caller holds. One at a
 * school whose exit is on record stays as the account's tie to the school, which deletes the account
 * if no school admitted it (`SchoolExit`).
 */
const forgetConfirmed = (
  sql: SqlClient.SqlClient,
  account: string,
  signedUp: ReadonlyArray<string>,
) =>
  sql`
    delete from access_sign_up s
    where s.account_id = ${account} and s.reservation_id in ${sql.in(signedUp)}
      and not exists (
        select 1 from access_reservation r join access_code c on c.id = r.code_id
        where r.id = s.reservation_id and ${exitRecorded(sql)}
      )
  `;

/**
 * Admits an account whose address was just confirmed to the school of the reservation the
 * confirming device carries, and spends the use. The reservation must be one a sign-up for this
 * address carried. Without one, or with one that can't spend a use, the account gets nothing.
 */
export const admitConfirmed = Effect.fn("AccessCodes.admitConfirmed")(function* (
  account: string,
  token: Option.Option<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = at(yield* DateTime.now);
  const tokenHash = Option.isNone(token) ? null : yield* digest(token.value);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (tokenHash !== null) yield* holdSchoolOf(sql, sql`r.token_hash = ${tokenHash}`);

      // Exclusive, as `Access.admit` takes it: a second confirmation, or a deletion, waits here
      // for this one to end.
      if (!(yield* AccountLock.hold(account, "update"))) return Option.none<Access.Admission>();

      // Every reservation its sign-ups carry, not only the device's: a use spent with any of them
      // meanwhile writes this account's sign-up too.
      const signedUp = yield* holdSignUpsOf(sql, [account]);

      if (signedUp.length === 0) return Option.none<Access.Admission>();

      const [held] =
        tokenHash === null
          ? []
          : yield* lockHeld(sql, sql`r.token_hash = ${tokenHash} and r.id in ${sql.in(signedUp)}`);

      yield* forgetConfirmed(sql, account, signedUp);
      yield* sql`
        update access_sign_up set password_hash = null
        where account_id = ${account} and reservation_id in ${sql.in(signedUp)}
      `;

      if (heldBack(held, now)) {
        yield* sql`
          update access_reservation set pending_account = ${account}
          where id = ${held.reservation} and pending_account is null
        `;
      }

      if (!available(held, now)) return Option.none<Access.Admission>();

      const admitted = yield* admitTo(account, held);

      // An account that had access already used up nothing.
      if (Option.isSome(admitted) && admitted.value.created) yield* spend(held, account, now);

      return admitted;
    }),
  );
});

/**
 * In `SchoolExit.cancel`'s transaction, which holds the school: admits each account at no school
 * whose confirmation only the exit held back (`pending_account`), spending the use as that
 * confirmation would have if the code still has one, the reservation's lifetime aside.
 */
export const admitKept = Effect.fn("AccessCodes.admitKept")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;
  const now = at(yield* DateTime.now);

  const pending = sql`
    r.pending_account is not null and r.spent_at is null
    and r.code_id in (select id from access_code where school_id = ${school})
  `;

  const found = yield* sql<{ readonly account: string }>`
    select distinct r.pending_account as account from access_reservation r
    where ${pending}
    order by 1
  `;

  // Every account before any reservation, since two accounts' sign-ups may carry one reservation.
  const accounts = yield* Effect.filter(found, ({ account }) =>
    AccountLock.hold(account, "update"),
  );

  if (accounts.length === 0) return 0;

  yield* holdSignUpsOf(
    sql,
    accounts.map(({ account }) => account),
  );

  let admitted = 0;

  for (const { account } of accounts) {
    const [held] = yield* lockHeld(
      sql,
      sql`${pending} and r.pending_account = ${account} order by r.id limit 1`,
    );

    const elsewhere = yield* sql`select 1 from school_access where account_id = ${account}`;

    if (!unspent(held, now) || elsewhere.length > 0) continue;

    const admission = yield* admitTo(account, held);

    if (Option.isNone(admission)) continue;

    yield* spend(held, account, now);
    yield* sql`update access_reservation set pending_account = null where id = ${held.reservation}`;
    yield* forgetConfirmed(sql, account, yield* holdSignUpsOf(sql, [account]));
    admitted++;
  }

  // A mark left on a reservation the codes may spend again would admit its account later, through
  // `admitPending` or another exit's cancel.
  yield* sql`update access_reservation r set pending_account = null where ${pending}`;

  if (admitted > 0) {
    yield* Effect.logInfo("A cancelled exit admitted sign-ups confirmed during it").pipe(
      Effect.annotateLogs({ school, admitted }),
    );
  }

  return admitted;
});

/**
 * Whether a sign-up without an address could take the reservation's use now. A passkey sign-up
 * asks before the device's prompt, so a lapsed reservation never leaves a passkey on the device
 * for an account that doesn't exist.
 */
export const usable = Effect.fn("AccessCodes.usable")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = at(yield* DateTime.now);

  return yield* sql.withTransaction(
    Effect.map(heldBy(sql, token), ([held]) => available(held, now)),
  );
});

/**
 * Spends the reservation's use for a sign-up without an address, before the account exists, and
 * answers whether there was one. Under the code's lock, so a code makes no more accounts than it
 * has uses, and a reservation makes one.
 */
export const takeUse = Effect.fn("AccessCodes.takeUse")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = at(yield* DateTime.now);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [held] = yield* heldBy(sql, token);

      if (!available(held, now)) return false;

      yield* spend(held, null, now);

      return true;
    }),
  );
});

/**
 * Whether the reservation's use made `account`, so a sign-up without an address that sends this
 * reservation and that account's card again may sign in to it. Any other reservation is another
 * sign-up's, even one whose use no account took yet.
 */
export const madeWith = Effect.fn("AccessCodes.madeWith")(function* (
  token: string,
  account: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly made: boolean }>`
    select exists (
      select 1 from access_reservation
      where token_hash = ${yield* digest(token)} and spent_by = ${account}
    ) as made
  `;

  return row?.made === true;
});

/**
 * Names the account a passkey sign-up is making with the use `takeUse` took, inside Better Auth's
 * transaction that makes it, so that if the admission after it fails, the admissions job knows
 * whom to admit.
 */
export const claim = Effect.fn("AccessCodes.claim")(function* (token: string, account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update access_reservation set pending_account = ${account}
    where token_hash = ${yield* digest(token)} and spent_at is not null and spent_by is null
  `;
});

/**
 * Gives a taken use back when the sign-up made no account. One that admitted an account stays, and
 * so does one whose claimed account exists, which the admissions job admits.
 */
export const returnUse = Effect.fn("AccessCodes.returnUse")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const [held] = yield* heldBy(sql, token);

      if (held === undefined || held.spentAt === null || held.spentBy !== null) return;

      if (held.pendingAccount !== null) {
        const made = yield* sql`select 1 from auth_user where id = ${held.pendingAccount}`;

        if (made.length > 0) return;
      }

      yield* sql`update access_code set uses = uses - 1 where id = ${held.id}`;
      yield* sql`
        update access_reservation set spent_at = null, pending_account = null
        where id = ${held.reservation}
      `;
    }),
  );
});

/**
 * Admits an account without an address, which a sign-up made with the use `takeUse` spent, to the
 * code's school, once: the reservation then names the account, and admits nobody again.
 */
const admitWith = Effect.fn("AccessCodes.admitWith")(function* (
  account: string,
  which: Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* holdSchoolOf(sql, which);

      // Exclusive, as `Access.admit` takes it, and before the reservation's lock. A card sign-up
      // holds the reservation already, from taking the use for an account nobody else sees.
      if (!(yield* AccountLock.hold(account, "update"))) return Option.none<Access.Admission>();

      const [held] = yield* lockHeld(sql, which);

      if (
        held === undefined ||
        held.spentAt === null ||
        held.spentBy !== null ||
        (held.pendingAccount !== null && held.pendingAccount !== account)
      ) {
        return Option.none<Access.Admission>();
      }

      yield* sql`
        update access_reservation set spent_by = ${account}, pending_account = null
        where id = ${held.reservation}
      `;

      return yield* admitTo(account, held);
    }),
  );
});

/** `admitWith` for the sign-up that carries the reservation's token. */
export const admitSignedUp = Effect.fn("AccessCodes.admitSignedUp")(function* (
  account: string,
  token: string,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* admitWith(account, sql`r.token_hash = ${yield* digest(token)}`);
});

/**
 * Admits every account a passkey sign-up claimed and whose admission failed after Better Auth made
 * it. A claim of an account that doesn't exist (yet) waits, and one that fails again stays for the
 * next run.
 */
export const admitPending = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const pending = yield* sql<{ readonly reservation: string; readonly account: string }>`
    select r.id as reservation, r.pending_account as account
    from access_reservation r join auth_user u on u.id = r.pending_account
    where r.pending_account is not null and r.spent_at is not null and r.spent_by is null
  `;

  yield* Effect.forEach(
    pending,
    ({ reservation, account }) =>
      admitWith(account, sql`r.id = ${reservation}`).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("A pending admission failed, and the next run tries again").pipe(
            Effect.annotateLogs({ failure: Jobs.failureTag(cause) }),
          ),
        ),
      ),
    { concurrency: 1, discard: true },
  );
}).pipe(Effect.withSpan("AccessCodes.admitPending"));

/** Every minute, `admitPending`, so a student whose admission failed waits a minute at most. */
export const layer = ClusterCron.make({
  name: "admissions",
  cron: Cron.parseUnsafe("* * * * *"),
  execute: admitPending.pipe(Effect.andThen(Jobs.recordRun("admissions"))),
}).pipe(Layer.provide(SyncServer.writers(Studienbuch.schema)));

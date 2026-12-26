/**
 * "Konto löschen" on the server (Art. 17 DSGVO), and a school's part of an account (`atSchool`).
 * The account, its ways in, keys, notebooks, school access and devices' sync state go in one
 * transaction, and its sessions end. What stays: ids in logs until they rotate out, and ciphertext no
 * key opens: photos without their account until `BlobJob` deletes them, and backups.
 */
import { AccountDeletion } from "@stu/api/AccountDeletion";
import type { School } from "@stu/core";
import { Blobs, Pokes, Ports } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { EmailCodes } from "../auth/EmailCodes.ts";
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { Sessions } from "../auth/Sessions.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Database } from "../infra/database/Database.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { DeletionList } from "../restore/DeletionList.ts";
import { DeletionStore } from "../restore/DeletionStore.ts";
import { AccountLock } from "./AccountLock.ts";

export * as Deletion from "./Deletion.ts";

/**
 * The sessions a deletion ended. Their rows go by SQL, past Better Auth's hooks, so the session
 * resolver hears of them here and the sync server closes their connections.
 */
export class Ended extends Context.Service<Ended, PubSub.PubSub<string>>()(
  "@stu/server/account/Deletion/Ended",
) {}

export const ended = Layer.effect(Ended)(PubSub.unbounded<string>());

/**
 * Deletes the account's sessions, or only those `only` names, in the caller's transaction, and
 * leaves each token's hash with `ending`, so its device wipes itself when it comes back, and with
 * `schoolEnded` for a school's exit. Answers the ids of the sessions that ended, which the caller
 * tells the resolver after the commit.
 */
export const endSessions = Effect.fn("Deletion.endSessions")(function* (
  account: string,
  ending: AccountDeletion.Ending,
  only: Option.Option<ReadonlyArray<string>>,
  schoolEnded = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const ids = Option.getOrNull(only);

  const ended = yield* sql<{ readonly id: string }>`
    with ended as (
      delete from auth_session
      where "userId" = ${account} and (${ids}::text[] is null or id = any(${ids}::text[]))
      returning id, token
    ), kept as (
      insert into deleted_session (token_hash, reason, school_ended)
      select encode(sha256(convert_to(token, 'UTF8')), 'hex'), ${ending}, ${schoolEnded} from ended
      on conflict do nothing
    )
    select id from ended
  `;

  return ended.map((row) => row.id);
});

/**
 * Deletes the account's rows in the caller's transaction once `guard` passed, and answers the ids
 * of the sessions that ended, or none for an account that is gone already. Each session leaves a
 * `deleted_session` row, so its device wipes itself when it comes back. The photos' time runs from
 * `on` (`Blobs.leave`).
 */
const deleteRows = Effect.fn("Deletion.deleteRows")(function* <E, R>(
  account: string,
  guard: Effect.Effect<void, E, R>,
  { on, schoolEnded }: { readonly on: DateTime.Utc; readonly schoolEnded: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  // It locks the account's spaces, the school's among them, which a publish holds for its run.
  yield* Database.waitLonger;

  const address = yield* AccountLock.take(account);

  if (Option.isNone(address)) return Option.none<ReadonlyArray<string>>();
  // Under the lock, so it sees what a path the deletion waited for changed, such as a new card
  // that ended the session asking.
  yield* guard;
  const email = address.value;

  // The reservations that name the account or carry its sign-ups, in id order and before its
  // spaces (`docs/internals/sign-up-locks.md`).
  yield* sql`
        select 1 from access_reservation
        where spent_by = ${account} or pending_account = ${account}
          or id in (select reservation_id from access_sign_up where account_id = ${account})
        order by id
        for update
      `;

  const notebooks = yield* sql<{ readonly id: string }>`
        select notebook_id as id from school_access where account_id = ${account}
      `;

  // Its spaces in id order, as commands and a school's publish lock them, before its memberships
  // go. A publish that grants a notebook's courses holds the notebook, then its memberships.
  yield* sql`
        select 1 from space
        where id = any(array(select space_id from space_member where account_id = ${account})
          || ${notebooks.map((row) => row.id)}::text[])
        order by id
        for no key update
      `;

  const sessions = yield* endSessions(account, "accountDeleted", Option.none(), schoolEnded);

  // The sessions the console ended before, as a lock does (`Containment`), whose devices kept
  // their copy while the account stood. Now they wipe themselves too.
  yield* sql`
    with ended as (delete from ended_session where account_id = ${account} returning token_hash)
    insert into deleted_session (token_hash, reason, school_ended)
    select token_hash, ${"accountDeleted" satisfies AccountDeletion.Ending}, ${schoolEnded} from ended
    on conflict do nothing
  `;

  // A device's sync identity, which no foreign key ties to the account. The commands it sent go
  // with it by `command_log`'s cascade: a push logs a command only for its client's own account.
  yield* sql`delete from sync_client where account_id = ${account}`;
  yield* sql`delete from sync_reset where account_id = ${account}`;
  // Its memberships, the course spaces its enrollments granted among them.
  yield* sql`delete from space_member where account_id = ${account}`;
  // Access names the notebook, which goes with its rows and key boxes. Its photos lose their account
  // now, and the bucket's copies go within the 35 days of the notice (`Blobs.collect`).
  yield* sql`delete from school_access where account_id = ${account}`;
  yield* Blobs.leave(
    notebooks.map((row) => row.id),
    on,
  );
  yield* Blobs.forget(account);
  yield* sql`delete from space where id = any(${notebooks.map((row) => row.id)})`;
  // The code's use stays spent, and names the account no more.
  yield* sql`
        update access_reservation set spent_by = null, pending_account = null
        where spent_by = ${account} or pending_account = ${account}
      `;
  yield* EmailCodes.drop(email);
  // Passkey challenges, which carry the account's id.
  yield* sql`delete from auth_verification where strpos(value, ${account}) > 0`;
  // Only development and preview keep mail.
  yield* sql`delete from captured_mail where lower("to") = ${email.toLowerCase()}`;
  // Cascades to its sessions with their staged cards, passwords, passkeys, key records, wrappers
  // with their seals, retired cards, recovery events, sign-ups and demo row.
  yield* sql`delete from auth_user where id = ${account}`;

  return Option.some(sessions);
});

/** How `run` deletes an account. */
export interface Options<E, R> {
  /**
   * Whether the deletion goes on the list that repeats it after a restore (`DeletionList`). One by a
   * rule doesn't, since the rule applies again, and neither does the repeat, whose entry is there.
   */
  readonly listed: boolean;
  /** Runs inside, under the account's lock, and stops the deletion by failing. */
  readonly guard?: Effect.Effect<void, E, R>;
  /** For a school's exit, whose devices then offer the entries before they wipe themselves. */
  readonly schoolEnded?: boolean;
  /** From when its photos' time runs, by default now. */
  readonly on?: DateTime.Utc;
}

/**
 * Deletes the account and everything the server keeps of it in one transaction, then ends its
 * sessions for this process's resolver (`Ended`), so no caller can delete without closing the
 * account's connections.
 */
export const run = Effect.fn("Deletion.run")(function* <E = never, R = never>(
  account: string,
  { listed, guard = Effect.void, schoolEnded = false, on }: Options<E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;

  const sessions = yield* sql.withTransaction(
    Effect.gen(function* () {
      const deleted = yield* deleteRows(account, guard, { on: on ?? now, schoolEnded });

      if (Option.isNone(deleted)) return [];

      if (listed) {
        yield* DeletionList.note(
          DeletionStore.Account.make({ account, schoolEnded }),
          yield* DateTime.now,
        );
      }

      return deleted.value;
    }),
  );

  yield* Effect.flatMap(Ended, (pubsub) => PubSub.publishAll(pubsub, sessions));
});

/**
 * Tells every serving process by `NOTIFY` that `sessions` ended, from a process that serves no
 * device, such as the console. The deletion committed, so a failed announcement leaves the sessions
 * to their next check.
 */
const announce = (sessions: ReadonlyArray<string>) =>
  Sessions.notify(sessions).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("A deletion's ended sessions weren't announced").pipe(
        Effect.annotateLogs({ sessions: sessions.length, failure: Jobs.failureTag(cause) }),
      ),
    ),
  );

/**
 * Runs `deleting`, such as `run`, with the sessions it ends collected here, and announces them
 * once it committed. Answers what it answered and how many sessions ended.
 */
export const announcing = <A, E, R>(deleting: Effect.Effect<A, E, R>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const ended = yield* PubSub.unbounded<string>();
      const heard = yield* PubSub.subscribe(ended);
      const value = yield* Effect.provideService(deleting, Ended, ended);
      const sessions = yield* PubSub.takeUpTo(heard, Number.POSITIVE_INFINITY);
      yield* announce(sessions);

      return { value, sessions: sessions.length };
    }),
  );

/** The school isn't among the account's, so no part of the account is that school's. */
export class NotAtSchool extends Schema.TaggedError<
  NotAtSchool,
  { readonly brand: unique symbol }
>()("Deletion.NotAtSchool", { account: Schema.String, school: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.account} isn't at ${this.school}, so that school's instruction covers nothing of it. Ask the school again and delete nothing.`;
  }
}

/** The ids of the school's space and the spaces it parents: courses and notebooks. */
const spacesOf = (sql: SqlClient.SqlClient, school: School.Id) =>
  sql`array(select id from space where id = ${school} or parent_id = ${school})`;

/**
 * Command-log entries `l` that keep a `Mutate`'s readable arguments for one of the school's spaces,
 * or that may, because they were logged before the log named spaces or by a release before that.
 */
export const keepsArguments = (sql: SqlClient.SqlClient, school: School.Id) => sql`
  l.kind = 'Mutate' and l.detail -> 'args' is not null
  and (l.space_ids is null or l.space_ids && ${spacesOf(sql, school)})
`;

/**
 * Under the account's lock, its part at a school, while the account stays: the ties of the school's
 * codes to it, its command log's readable arguments for the school's spaces, its resets and
 * memberships there, its access, and its notebook with the notebook's rows and key boxes. Its
 * devices drop them at their next pull, which the poke brings on at once for those connected.
 */
const leave = Effect.fn("Deletion.leave")(function* (
  account: string,
  school: School.Id,
  on: DateTime.Utc,
) {
  const sql = yield* SqlClient.SqlClient;

  const ofSchool = sql`code_id in (select id from access_code where school_id = ${school})`;

  // The school's reservations that name the account or carry its sign-ups, in id order and before
  // its spaces (`docs/internals/sign-up-locks.md`).
  yield* sql`
    select 1 from access_reservation
    where ${ofSchool}
      and (spent_by = ${account} or pending_account = ${account}
        or id in (select reservation_id from access_sign_up where account_id = ${account}))
    order by id
    for update
  `;

  // Its spaces at the school in id order, as `deleteRows` locks them, before its memberships go.
  yield* sql`
    select 1 from space
    where id = any(${spacesOf(sql, school)})
      and (id in (select space_id from space_member where account_id = ${account})
        or id in (select notebook_id from school_access where account_id = ${account}))
    order by id
    for no key update
  `;

  // The legal thread's Q7: ids, sizes and hashes may age out, the arguments may not. Deleting
  // the entries would break the gapless prefix a device's refusals and `Forgotten` rely on.
  yield* sql`
    update command_log l
    set detail = jsonb_build_object('argsBytes', octet_length((l.detail -> 'args')::text))
    where l.client_id in (select id from sync_client where account_id = ${account})
      and ${keepsArguments(sql, school)}
  `;

  yield* sql`
    delete from access_sign_up
    where account_id = ${account}
      and reservation_id in (select id from access_reservation where ${ofSchool})
  `;

  // The code's use stays spent, and names the account no more.
  yield* sql`
    update access_reservation
    set spent_by = nullif(spent_by, ${account}), pending_account = nullif(pending_account, ${account})
    where ${ofSchool} and (spent_by = ${account} or pending_account = ${account})
  `;

  yield* sql`
    delete from sync_reset where account_id = ${account} and space_id = any(${spacesOf(sql, school)})
  `;

  // No foreign key cascades the memberships its notebook granted (`granted_by` has none).
  yield* sql`
    delete from space_member where account_id = ${account} and space_id = any(${spacesOf(sql, school)})
  `;

  const access = yield* sql<{ readonly notebook: string }>`
    delete from school_access where account_id = ${account} and school_id = ${school}
    returning notebook_id as notebook
  `;

  // Its rows, key boxes and resets cascade. Its photos lose their account now, with the ones the
  // student removed before.
  yield* Blobs.leave(
    access.map(({ notebook }) => notebook),
    on,
  );
  yield* Blobs.forgetUnnamed(account);
  yield* sql`delete from space where id = any(${access.map(({ notebook }) => notebook)})`;
  yield* Pokes.notify({ spaces: [], accounts: [account] });
});

/**
 * The account's part at the school, as its exit or its instruction deletes it (legal, 12.12.): with
 * no other school the whole account (`run`), else {@link leave}, which ends no session. `also` runs in
 * its transaction once the account is found there, and the photos' time runs from `on`, or now.
 * Answers which, or none once it's gone, and lists which, since a backup may name other schools.
 */
export const atSchool = Effect.fn("Deletion.atSchool")(function* <E = never, R = never>(
  account: string,
  school: School.Id,
  {
    also = Effect.void,
    on: day,
    schoolEnded = false,
  }: {
    readonly also?: Effect.Effect<void, E, R>;
    readonly on?: DateTime.Utc;
    readonly schoolEnded?: boolean;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const on = day ?? (yield* DateTime.now);

  const outcome = yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* Database.waitLonger;

      // Exclusively, as `deleteRows` takes it again, so no school admits or drops it meanwhile.
      if (Option.isNone(yield* AccountLock.take(account))) return Option.none();

      const schools = yield* sql<{ readonly school: string }>`
        select school_id as school from school_access where account_id = ${account}
      `;

      if (!schools.some((row) => row.school === school)) {
        return yield* NotAtSchool.make({ account, school });
      }

      yield* also;

      const at = yield* DateTime.now;

      if (schools.length > 1) {
        yield* leave(account, school, on);
        yield* DeletionList.note(DeletionStore.Part.make({ account, school }), at);

        return Option.some({ deleted: false, sessions: [] });
      }

      const deleted = yield* deleteRows(account, Effect.void, { on, schoolEnded });
      yield* DeletionList.note(DeletionStore.Account.make({ account, schoolEnded }), at);

      return Option.map(deleted, (sessions) => ({ deleted: true, sessions }));
    }),
  );

  yield* announce(Option.match(outcome, { onNone: () => [], onSome: (it) => it.sessions }));

  return Option.map(outcome, ({ deleted, sessions }) => ({ deleted, sessions: sessions.length }));
});

/**
 * After a restore, deletes the account's part at the school again, and never the account, also when
 * the restored database names no other school. Its photos' time runs from `on`. With `admittedBy`, a
 * part the school admitted later stays.
 */
export const partAgain = Effect.fn("Deletion.partAgain")(function* (
  account: string,
  school: School.Id,
  { on, admittedBy }: { readonly on: DateTime.Utc; readonly admittedBy?: DateTime.Utc },
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* Database.waitLonger;
      yield* AccountLock.take(account);

      const found = yield* sql`
        select 1 from school_access
        where account_id = ${account} and school_id = ${school}
          and admitted_at <= coalesce(${admittedBy === undefined ? null : DateTime.toDateUtc(admittedBy)}::timestamptz, 'infinity')
      `;

      if (found.length > 0) yield* leave(account, school, on);
    }),
  );
});

/**
 * The sync engine's `Ports.Accounts`: `AccountLock.hold`, so a command waits for a deletion under
 * way and finds the account gone after it.
 */
export const accounts = Layer.effect(
  Ports.Accounts,
  Effect.map(SqlClient.SqlClient, (sql) =>
    Ports.Accounts.of({
      hold: (account) =>
        AccountLock.hold(account, "share").pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    }),
  ),
);

/**
 * The bearer token in a request's `Authorization`, split as Better Auth's bearer plugin splits it:
 * the session token and its signature, URL-decoded if it is encoded.
 */
const bearerOf = (headers: Headers.Headers) =>
  Option.flatMap(Headers.get(headers, "authorization"), (value) => {
    if (value.slice(0, 7).toLowerCase() !== "bearer ") return Option.none();

    const raw = value.slice(7).trim();

    const decoded = raw.includes("%")
      ? Option.liftThrowable(decodeURIComponent)(raw)
      : Option.some(raw);

    return Option.flatMap(decoded, (signed) => {
      const [token = "", signature = ""] = signed.split(".");

      return token === "" || signature === "" ? Option.none() : Option.some({ token, signature });
    });
  });

const encoder = new TextEncoder();

/**
 * At least 32 characters, as `AUTH_SECRET` was, so an empty secret file can't let anyone sign a raw
 * token from a dump.
 */
const OldSecret = Schema.String.check(Schema.isMinLength(32));

/**
 * A day as `YYYY-MM-DD`, at its start in UTC. `new Date` alone would read "12.03.2027" as
 * 2 December.
 */
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).pipe(
  Schema.decodeTo(Schema.Date, SchemaTransformation.dateFromString),
);

/**
 * `AUTH_SECRET` before its last rotation, until `AUTH_SECRET_PREVIOUS_UNTIL`: a removed device still
 * wipes itself with a bearer it signed, and a renewal's receipt it made still counts (`Receipts`).
 * No session resolves under it. One without the other stops the server from starting.
 */
export const previousSecret = Config.all({
  secret: Config.option(Config.schema(Schema.Redacted(OldSecret), "AUTH_SECRET_PREVIOUS")),
  until: Config.option(Config.schema(Day, "AUTH_SECRET_PREVIOUS_UNTIL")),
}).pipe(
  Config.flatMap(({ secret, until }) =>
    Option.isSome(secret) === Option.isSome(until)
      ? Config.succeed(Option.all({ secret, until }))
      : Config.fail(
          new ConfigProvider.SourceError({
            message: "Set AUTH_SECRET_PREVIOUS and AUTH_SECRET_PREVIOUS_UNTIL together, or neither",
          }),
        ),
  ),
);

/**
 * The session token of a bearer whose signature one of `secrets` made, as the bearer plugin checks
 * it (`requireSignature`): a raw token from a dump or a backup answers nothing.
 */
const signedToken = Effect.fn("Deletion.signedToken")(function* (
  headers: Headers.Headers,
  secrets: ReadonlyArray<Redacted.Redacted>,
) {
  const bearer = bearerOf(headers);

  if (Option.isNone(bearer)) return Option.none<string>();
  const { token, signature } = bearer.value;
  const bytes = Base64.decode(signature);

  if (Result.isFailure(bytes)) return Option.none<string>();

  const signer = yield* Effect.findFirst(secrets, (secret) =>
    Effect.tryPromise(() =>
      crypto.subtle
        .importKey(
          "raw",
          encoder.encode(Redacted.value(secret)),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["verify"],
        )
        .then((key) =>
          crypto.subtle.verify("HMAC", key, new Uint8Array(bytes.success), encoder.encode(token)),
        ),
    ).pipe(Effect.orElseSucceed(() => false)),
  );

  return Option.as(signer, token);
});

const decodeWhy = Schema.decodeUnknownEffect(AccountDeletion.WhyEnded);

/** Why the token's session ended, if a deletion or a removal ended it (`endSessions`). */
export const whyEnded = Effect.fn("Deletion.whyEnded")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  const [found] = yield* sql`
    select reason as ending, school_ended as "schoolEnded" from deleted_session
    where token_hash = encode(sha256(convert_to(${token}, 'UTF8')), 'hex')
  `;

  // Only `endSessions` writes the reason, so one that doesn't decode is a defect.
  return found === undefined
    ? Option.none<typeof AccountDeletion.WhyEnded.Type>()
    : Option.some(yield* Effect.orDie(decodeWhy(found)));
});

/** `whyEnded`'s ending alone, as `AccountDeletion.endedBy` answers it. */
export const endedBy = (token: string) =>
  Effect.map(
    whyEnded(token),
    Option.map(({ ending }) => ending),
  );

/** How long an `ended_session` row stays after its session ended (ADR 0049). */
export const endedDays = 90;

/** How long a `deleted_session` row stays after it was written (ADR 0049). */
export const deletedMonths = 13;

/**
 * Deletes the token hashes whose time is over at `now` (`endedDays`, `deletedMonths`). A device that comes back later keeps its copy. Answers how many rows went.
 */
export const forgetSessions = Effect.fn("Deletion.forgetSessions")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  // Months and days count in UTC, from each row's own instant, as `DateTime.add` counts them.
  const utcNow = sql`(${DateTime.toDate(now)}::timestamptz at time zone 'UTC')`;

  const ended = yield* sql`
    delete from ended_session
    where (ended_at at time zone 'UTC') + make_interval(days => ${endedDays}) <= ${utcNow}
    returning 1
  `;

  const deleted = yield* sql`
    delete from deleted_session
    where (deleted_at at time zone 'UTC') + make_interval(months => ${deletedMonths}) <= ${utcNow}
    returning 1
  `;

  const counts = { ended: ended.length, deleted: deleted.length };

  if (counts.ended + counts.deleted > 0) {
    yield* Effect.logInfo("Deleted the session hashes past their retention").pipe(
      Effect.annotateLogs(counts),
    );
  }

  return counts;
});

/** `whyEnded` for the request's signed bearer token: none for a token the server didn't sign. */
const endedFor = Effect.fn("Deletion.endedFor")(function* (
  headers: Headers.Headers,
  secrets: ReadonlyArray<Redacted.Redacted>,
) {
  const token = yield* signedToken(headers, secrets);

  return Option.isNone(token)
    ? Option.none<typeof AccountDeletion.WhyEnded.Type>()
    : yield* whyEnded(token.value);
});

/** A failing database answers `Unavailable`: the device asks again until it gets an answer. */
const unanswered = <A, R>(effect: Effect.Effect<A, SqlError.SqlError, R>) =>
  effect.pipe(
    Effect.catchTags({
      SqlError: (error) =>
        Effect.andThen(
          Effect.logWarning("A device's question about its ended session went unanswered", error),
          Effect.fail(AccountDeletion.Unavailable.make()),
        ),
    }),
  );

export const handlers = AccountDeletion.Rpcs.toLayer(
  Effect.gen(function* () {
    const sessions = yield* Ports.SessionResolver;
    const sql = yield* SqlClient.SqlClient;
    const pubsub = yield* Ended;
    const secret = yield* Config.Redacted("AUTH_SECRET");
    const previous = yield* previousSecret;

    /** The secrets whose signature tells a device why its session ended, now. */
    const signers = Effect.map(Clock.currentTimeMillis, (now) =>
      Option.match(
        Option.filter(previous, ({ until }) => now < until.getTime()),
        {
          onNone: () => [secret],
          onSome: ({ secret: old }) => [secret, old],
        },
      ),
    );

    // A failing database fails "delete" as a defect. `routes/Busy.ts` answers one that may go again.
    return AccountDeletion.Rpcs.of({
      "AccountDeletion.delete": Effect.fn("Deletion.delete")(
        function* (_, { headers }) {
          const session = yield* sessions.resolve(headers);

          if (Option.isNone(session)) return yield* AccountDeletion.SignedOut.make();

          const { accountId, sessionId } = session.value;

          // Before the sign-in check, so a tester isn't asked to confirm for a refusal.
          if (
            yield* DemoAccounts.isDemo(accountId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            )
          ) {
            return yield* AccountDeletion.DemoAccount.make();
          }

          const fresh = Effect.flatMap(FreshSignIn.isFresh(accountId, sessionId), (isFresh) =>
            isFresh ? Effect.void : Effect.fail(AccountDeletion.NotFresh.make()),
          );

          yield* run(accountId, { listed: true, guard: fresh }).pipe(
            Effect.provideService(Ended, pubsub),
            Effect.provideService(SqlClient.SqlClient, sql),
          );
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      // The release before `endedBy` wipes itself on `true`, also after a removal.
      "AccountDeletion.deleted": Effect.fn("Deletion.deleted")(function* (_, { headers }) {
        return Option.isSome(yield* endedFor(headers, yield* signers));
      }, unanswered),
      "AccountDeletion.endedBy": Effect.fn("Deletion.endedBy")(function* (_, { headers }) {
        const found = yield* endedFor(headers, yield* signers);

        return Option.getOrNull(Option.map(found, ({ ending }) => ending));
      }, unanswered),
      "AccountDeletion.whyEnded": Effect.fn("Deletion.whyEnded")(function* (_, { headers }) {
        return Option.getOrNull(yield* endedFor(headers, yield* signers));
      }, unanswered),
    });
  }),
);

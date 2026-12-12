/**
 * "Konto löschen" on the server (Art. 17 DSGVO). The account, its ways in, its keys, its notebooks
 * with their ciphertext, its school access and its devices' sync state go in one transaction, and
 * its sessions end. What stays: ids in logs until they rotate out, and backups until they expire,
 * whose ciphertext no key opens once the key records are gone. Nothing readable about the student.
 */
import { AccountDeletion } from "@stu/api/AccountDeletion";
import { Ports } from "@stu/sync/server";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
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
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Database } from "../infra/database/Database.ts";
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

/** The email-OTP plugin's code types, whose identifier is `<type>-otp-<address>`. */
const codeTypes = ["email-verification", "sign-in", "forget-password", "change-email"];

/**
 * Deletes the account's sessions, or only those `only` names, in the caller's transaction, and
 * leaves each token's hash with `ending`, so its device wipes itself when it comes back. Answers
 * the ids of the sessions that ended, which the caller tells the resolver after the commit.
 */
export const endSessions = Effect.fn("Deletion.endSessions")(function* (
  account: string,
  ending: AccountDeletion.Ending,
  only: Option.Option<ReadonlyArray<string>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const ids = Option.getOrNull(only);

  const ended = yield* sql<{ readonly id: string }>`
    with ended as (
      delete from auth_session
      where "userId" = ${account} and (${ids}::text[] is null or id = any(${ids}::text[]))
      returning id, token
    ), kept as (
      insert into deleted_session (token_hash, reason)
      select encode(sha256(convert_to(token, 'UTF8')), 'hex'), ${ending} from ended
      on conflict do nothing
    )
    select id from ended
  `;

  return ended.map((row) => row.id);
});

/**
 * Deletes the account's rows in the caller's transaction once `guard` passed, and answers the ids
 * of the sessions that ended. Each session leaves a `deleted_session` row, so its device wipes
 * itself when it comes back. An account that is gone already deletes nothing.
 */
const deleteRows = Effect.fn("Deletion.deleteRows")(function* <E, R>(
  account: string,
  guard: Effect.Effect<void, E, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  // It locks the account's spaces, the school's among them, which a publish holds for its run.
  yield* Database.waitLonger;

  const address = yield* AccountLock.take(account);

  if (Option.isNone(address)) return [];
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

  const sessions = yield* endSessions(account, "accountDeleted", Option.none());

  // A device's sync identity, which no foreign key ties to the account. The commands it sent go
  // with it by `command_log`'s cascade: a push logs a command only for its client's own account.
  yield* sql`delete from sync_client where account_id = ${account}`;
  yield* sql`delete from sync_reset where account_id = ${account}`;
  // Its memberships, the course spaces its enrollments granted among them.
  yield* sql`delete from space_member where account_id = ${account}`;
  // Access names the notebook, which goes with its rows and key boxes.
  yield* sql`delete from school_access where account_id = ${account}`;
  yield* sql`delete from space where id = any(${notebooks.map((row) => row.id)})`;
  // The code's use stays spent, and names the account no more.
  yield* sql`
        update access_reservation set spent_by = null, pending_account = null
        where spent_by = ${account} or pending_account = ${account}
      `;
  // Codes for the address, by Better Auth's identifiers for them, and passkey challenges, which
  // carry the account's id.
  yield* sql`
        delete from auth_verification
        where identifier = any(${codeTypes.map((type) => `${type}-otp-${email}`)})
          or strpos(value, ${account}) > 0
      `;
  // Only development and preview keep mail.
  yield* sql`delete from captured_mail where lower("to") = ${email.toLowerCase()}`;
  // Cascades to its sessions with their staged cards, passwords, passkeys, key records, wrappers
  // with their seals, retired cards, recovery events, sign-ups and demo row.
  yield* sql`delete from auth_user where id = ${account}`;

  return sessions;
});

/**
 * Deletes the account and everything the server keeps of it in one transaction, after `guard`
 * passed inside it under the account's lock, then ends its sessions for this process's resolver
 * (`Ended`), so no caller can delete without closing the account's connections.
 */
export const run = Effect.fn("Deletion.run")(function* <E = never, R = never>(
  account: string,
  guard: Effect.Effect<void, E, R> = Effect.void,
) {
  const sql = yield* SqlClient.SqlClient;
  const sessions = yield* sql.withTransaction(deleteRows(account, guard));

  yield* Effect.flatMap(Ended, (pubsub) => PubSub.publishAll(pubsub, sessions));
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
 * `AUTH_SECRET` before its last rotation, and the day it stops counting
 * (`AUTH_SECRET_PREVIOUS_UNTIL`). Only the question why a session ended reads it, so a device a
 * student removed still wipes itself when it comes back with a bearer the old secret signed. No
 * session resolves under it. One without the other stops the server from starting.
 */
const previousSecret = Config.all({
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

const decodeEnding = Schema.decodeUnknownEffect(AccountDeletion.Ending);

/** Why the token's session ended, if a deletion or a removal ended it (`endSessions`). */
export const endedBy = Effect.fn("Deletion.endedBy")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  const [found] = yield* sql<{ readonly reason: string }>`
    select reason from deleted_session
    where token_hash = encode(sha256(convert_to(${token}, 'UTF8')), 'hex')
  `;

  // Only `endSessions` writes the reason, so one that doesn't decode is a defect.
  return found === undefined
    ? Option.none<AccountDeletion.Ending>()
    : Option.some(yield* Effect.orDie(decodeEnding(found.reason)));
});

/** `endedBy` for the request's signed bearer token: none for a token the server didn't sign. */
const endedFor = Effect.fn("Deletion.endedFor")(function* (
  headers: Headers.Headers,
  secrets: ReadonlyArray<Redacted.Redacted>,
) {
  const token = yield* signedToken(headers, secrets);

  return Option.isNone(token) ? Option.none<AccountDeletion.Ending>() : yield* endedBy(token.value);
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

    // A failing database fails "delete" as a defect, without a reason the device could act on.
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

          yield* run(accountId, fresh).pipe(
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
        return Option.getOrNull(yield* endedFor(headers, yield* signers));
      }, unanswered),
    });
  }),
);

/**
 * "Geräte und Schlüssel" on the server: every way into an account, and removing some or none of
 * them with the renewal of the root key in one transaction (ADR 0043, 0048). Only a removal that
 * renews deletes a passkey or the card, so a sign-in without the key can't strip the account of
 * its ways back to the notebook, and the renewal seals to exactly the list the student confirmed.
 */
import { getAuthenticatorName } from "@better-auth/passkey";
import { Devices } from "@stu/api/Devices";
import { Keys } from "@stu/api/Keys";
import { WaysIn as Api } from "@stu/api/WaysIn";
import { CryptoSuite, Wrapper } from "@stu/e2ee";
import { Ports } from "@stu/sync/server";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountAddress } from "../auth/AccountAddress.ts";
import { Auth } from "../auth/Auth.ts";
import { CardLogins } from "../auth/CardLogins.ts";
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { Receipts } from "../keys/Receipts.ts";
import { AccountLock } from "./AccountLock.ts";
import { Deletion } from "./Deletion.ts";

export * as WaysIn from "./WaysIn.ts";

const dateTime = (date: Date | null) => (date === null ? null : DateTime.fromDateUnsafe(date));

/**
 * The account's sessions that haven't expired, the oldest sign-in first, with `current` marked. The
 * console asks without a session.
 */
export const devices = Effect.fn("WaysIn.devices")(function* (
  account: string,
  current: Option.Option<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly id: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
  }>`
    select id, "createdAt", "updatedAt" from auth_session
    where "userId" = ${account} and "expiresAt" > now()
    order by "createdAt", id
  `;

  return rows.map((row) =>
    Devices.Device.make({
      id: row.id,
      signedInAt: DateTime.fromDateUnsafe(row.createdAt),
      renewedAt: DateTime.fromDateUnsafe(row.updatedAt),
      current: Option.contains(current, row.id),
    }),
  );
});

/** The account's passkeys, oldest first, each with its newest seal fetch. */
const passkeys = Effect.fn("WaysIn.passkeys")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly id: string;
    readonly credentialId: string;
    readonly aaguid: string | null;
    readonly deviceType: string;
    readonly backedUp: boolean;
    readonly transports: string | null;
    readonly createdAt: Date | null;
    readonly lastUsed: Date | null;
  }>`
    select p.id, p."credentialID" as "credentialId", p.aaguid, p."deviceType", p."backedUp",
      p.transports, p."createdAt",
      (select max(e.at) from recovery_event e
        where e.account_id = p."userId" and e.method = 'prf'
          and e.credential_id = p."credentialID") as "lastUsed"
    from auth_passkey p
    where p."userId" = ${account}
    order by p."createdAt", p.id
  `;

  return rows.map((row) =>
    Api.Passkey.make({
      id: row.id,
      credentialId: row.credentialId,
      aaguid: row.aaguid,
      provider: getAuthenticatorName(row.aaguid) ?? null,
      deviceType: row.deviceType,
      backedUp: row.backedUp,
      // Better Auth joins them with commas.
      transports: (row.transports ?? "").split(",").filter((transport) => transport !== ""),
      createdAt: dateTime(row.createdAt),
      lastUsed: dateTime(row.lastUsed),
    }),
  );
});

/**
 * The account's Notfallkarte, or none while it has neither a card login nor a card wrapper. An
 * opening doesn't say which card it used, so only one after the card was made counts as this one's.
 */
const cardOf = Effect.fn("WaysIn.cardOf")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{
    readonly signsIn: boolean;
    readonly wrapped: boolean;
    readonly lastUsed: Date | null;
  }>`
    select
      exists (
        select 1 from auth_account
        where "userId" = ${account} and "providerId" = ${CardLogins.provider}
      ) as "signsIn",
      exists (
        select 1 from key_wrapper
        where account_id = ${account} and kind = ${Wrapper.kindByte.code}
      ) as wrapped,
      (select max(at) from recovery_event
        where account_id = ${account} and method = 'code' and at > (
          select min(created_at) from key_wrapper
          where account_id = ${account} and kind = ${Wrapper.kindByte.code}
            and unconfirmed_login is null
        )) as "lastUsed"
  `;

  if (row === undefined || (!row.signsIn && !row.wrapped)) return null;

  return Api.Card.make({ signsIn: row.signsIn, lastUsed: dateTime(row.lastUsed) });
});

/** Every way in, and the key state a renewal is built from, read in one snapshot. */
export const list = Effect.fn("WaysIn.list")(function* (
  account: string,
  current: Option.Option<string>,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set transaction isolation level repeatable read, read only`;
      const keys = yield* KeyStore.state(account, current);
      const listed = new Set(keys.wrappers.map(({ statement }) => statement.id));

      const added = yield* sql<{ readonly id: string; readonly session: string | null }>`
        select id, created_by_session as session from key_wrapper
        where account_id = ${account}
        order by created_at, id
      `;

      return Api.List.make({
        devices: yield* devices(account, current),
        passkeys: yield* passkeys(account),
        card: yield* cardOf(account),
        added: added
          .filter(({ id }) => listed.has(id))
          .map(({ id, session }) => Api.Added.make({ wrapperId: id, session })),
        keys,
        // The console lists without a session, which no removal can follow.
        fresh: yield* Option.match(current, {
          onNone: () => Effect.succeed(false),
          onSome: (session) => FreshSignIn.mayChangeWays(account, session),
        }),
      });
    }),
  );
});

/** What a removal names. */
export interface Removal {
  readonly sessions: ReadonlyArray<string>;
  /** By Better Auth's passkey id. */
  readonly passkeys: ReadonlyArray<string>;
  /** Every Notfallkarte. */
  readonly card: boolean;
  /** Only the ones the student hasn't confirmed. */
  readonly unconfirmed?: boolean | undefined;
  readonly rotation: Option.Option<Keys.Rotation>;
}

/** Which Notfallkarten a removal takes. */
type Cards = Parameters<typeof KeyStore.dropRemoved>[1];

const cardsOf = ({ card, unconfirmed }: Removal): Cards =>
  card ? "all" : unconfirmed === true ? "unconfirmed" : "none";

/** Deletes the logins of `cards`, in the caller's transaction, before their wrappers go. */
const dropLogins = Effect.fn("WaysIn.dropLogins")(function* (account: string, cards: Cards) {
  const sql = yield* SqlClient.SqlClient;

  if (cards === "none") return;

  yield* sql`
    delete from auth_account a
    where a."userId" = ${account} and a."providerId" = ${CardLogins.provider}
      and (${cards === "all"}::boolean or exists (
        select 1 from key_wrapper w
        where w.account_id = ${account} and w.unconfirmed_login = a."accountId"
      ))
  `;
});

/**
 * Whether the account would keep no way to sign in, neither its address with a password nor a
 * passkey nor the login of a card the student confirmed, once the removal deleted `passkeys` and
 * `cards`. Counted under the account's lock, so two removals count one after the other.
 */
const isLastWayIn = Effect.fn("WaysIn.isLastWayIn")(function* (
  account: string,
  passkeys: ReadonlyArray<string>,
  cards: Cards,
) {
  const sql = yield* SqlClient.SqlClient;

  if (passkeys.length === 0 && cards === "none") return false;

  if (yield* AccountAddress.signsIn(account)) return false;

  const left = yield* sql`
    select 1 from auth_passkey
    where "userId" = ${account} and not (id = any(${passkeys}::text[]))
  `;

  return left.length === 0 && (cards === "all" || !(yield* CardLogins.confirmed(account)));
});

/**
 * The named sessions of the account that live, with their tokens' SHA-256, which a renewal due
 * keeps. Held, so a sign-out or a passkey sign-in on Better Auth's pool waits for the removal.
 */
const held = Effect.fn("WaysIn.held")(function* (account: string, sessions: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly id: string; readonly hash: string }>`
    select id, encode(sha256(convert_to(token, 'UTF8')), 'hex') as hash from auth_session
    where "userId" = ${account} and id = any(${sessions}::text[]) and "expiresAt" > now()
    order by id
    for update
  `;
});

/**
 * Removes ways in for the caller's fresh `session` in one transaction: the account's lock, the
 * removal's deletes, then the renewal (`KeyStore.renew`), so a refused renewal rolls all back. With
 * a rotation it may name nothing, and then only renews. Answers the sessions that ended, which the
 * caller tells the resolver after the commit, and the renewal as the server keeps it.
 */
export const remove = Effect.fn("WaysIn.remove")(function* (
  account: string,
  session: string,
  removal: Removal,
) {
  const sql = yield* SqlClient.SqlClient;
  const sessions = [...new Set(removal.sessions)];
  const chosen = [...new Set(removal.passkeys)];
  const cards = cardsOf(removal);

  // A device leaves by signing out, which asks about its unsent changes first. Only a device that
  // holds the key, and so renews in the same call, removes a way back to the notebook, or nothing:
  // one that rejoined the account's chain renews once the student kept every way in (ADR 0048).
  if (
    sessions.includes(session) ||
    (Option.isNone(removal.rotation) &&
      (sessions.length === 0 || chosen.length > 0 || cards !== "none"))
  ) {
    return yield* Keys.Invalid.make({ reason: "removal" });
  }

  // Before the sign-in check, so a tester isn't asked to confirm for a refusal.
  if (yield* DemoAccounts.isDemo(account)) return yield* Devices.DemoAccount.make();

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // Exclusive, so a push under way commits before the renewal is due, and none after it seals
      // under the old key.
      yield* KeyStore.holdCaller(account, session, "update");

      if (!(yield* FreshSignIn.mayChangeWays(account, session))) return yield* Keys.NotFresh.make();

      const live = yield* held(account, sessions);

      const found = yield* sql<{ readonly id: string }>`
        select id from auth_passkey
        where "userId" = ${account} and id = any(${chosen}::text[])
        order by id
        for update
      `;

      const cardGone =
        cards === "all"
          ? (yield* cardOf(account)) === null
          : cards === "unconfirmed" && (yield* KeyStore.unconfirmedCards(account)).length === 0;

      if (live.length !== sessions.length || found.length !== chosen.length || cardGone) {
        return yield* Api.Gone.make();
      }

      if (yield* isLastWayIn(account, chosen, cards)) return yield* Api.LastWayIn.make();

      // One that waits goes with any renewal sent again, which kept no seal for it.
      const [card] =
        cards === "all"
          ? yield* sql<{ readonly id: string }>`
              select id from key_wrapper
              where account_id = ${account} and kind = ${Wrapper.kindByte.code}
              order by unconfirmed_login is null desc, created_at desc
              limit 1
            `
          : [];

      const ended = yield* Deletion.endSessions(account, "deviceRemoved", Option.some(sessions));

      if (Option.isSome(removal.rotation)) {
        yield* sql`delete from auth_passkey where "userId" = ${account} and id = any(${chosen}::text[])`;

        yield* dropLogins(account, cards);
        yield* KeyStore.dropRemoved(account, cards);
      }

      yield* KeyStore.removed(
        account,
        live.map((each) => each.hash),
      );

      if (Option.isNone(removal.rotation)) return { ended, kept: Option.none<Keys.Kept>() };
      const { record, wrappers, boxes, basis } = removal.rotation.value;

      // Without staged cards, which end: the list shows none to keep.
      const kept = yield* KeyStore.renew(
        account,
        Keys.Rotation.make(
          basis === undefined ? { record, wrappers, boxes } : { record, wrappers, boxes, basis },
        ),
        Keys.Ended.make(
          card === undefined
            ? { sessions: [], passkeys: chosen }
            : { sessions: [], passkeys: chosen, card: card.id },
        ),
      );

      return { ended, kept: Option.some(kept) };
    }),
  );
});

/**
 * Removes devices the student named to an operator (`Containment.removeDevices`), as `remove`
 * removes them without a renewal, but under the account's lock alone: the console has no session.
 * So it never removes a passkey or the card (ADR 0043), and its renewal due drops the passkey links
 * of ended sessions, as the console's other containment does (ADR 0047). Answers the ended ids.
 */
export const removeDevices = Effect.fn("WaysIn.removeDevices")(function* (
  account: string,
  sessions: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const named = [...new Set(sessions)];

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* AccountLock.hold(account, "update");
      const live = yield* held(account, named);

      if (live.length !== named.length) return yield* Api.Gone.make();

      const ended = yield* Deletion.endSessions(account, "deviceRemoved", Option.some(named));

      yield* KeyStore.removed(
        account,
        live.map((each) => each.hash),
        true,
      );

      return ended;
    }),
  );
});

/** Whether `card` is the statement id of the account's Notfallkarte still. */
const isCard = Effect.fn("WaysIn.isCard")(function* (account: string, card: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql`
    select 1 from key_wrapper
    where account_id = ${account} and id = ${card} and kind = ${Wrapper.kindByte.code}
  `;

  return row !== undefined;
});

/**
 * Sends again renewals a restore took back (`Keys.resend`), oldest first, a transaction each, up to
 * the first the server doesn't take (`KeyStore.judge`), and keeps a card that is the last way in.
 * `tell` hears of the sessions each one ended once it commits, also when a later one fails.
 */
export const resend = Effect.fn("WaysIn.resend")(function* (
  account: string,
  session: string,
  operations: ReadonlyArray<Keys.Kept>,
  tell: (ended: ReadonlyArray<string>) => Effect.Effect<void>,
) {
  const sql = yield* SqlClient.SqlClient;
  const receipts = yield* Receipts.Service;
  const outcomes: Array<Keys.Outcome> = [];
  const dropped: Array<string> = [];

  for (const kept of operations) {
    const answer: {
      readonly outcome: Keys.Outcome;
      readonly dropped?: ReadonlyArray<string>;
    } = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* KeyStore.holdCaller(account, session, "update");

          if (!(yield* receipts.check(kept))) return { outcome: "invalid" } as const;
          const judged = yield* KeyStore.judge(account, kept);

          if (judged.verdict !== "next") return { outcome: judged.verdict } as const;
          const { sessions, passkeys, card } = kept.ended;

          const live = yield* sql<{ readonly id: string }>`
          select id from auth_session
          where "userId" = ${account} and id <> ${session} and "expiresAt" > now()
            and encode(sha256(convert_to(token, 'UTF8')), 'hex') = any(${sessions}::text[])
          order by id
          for update
        `;

          const gone = yield* Deletion.endSessions(
            account,
            "deviceRemoved",
            Option.some(live.map((each) => each.id)),
          );

          // A restore may have taken back the way in the student added before this removal, and
          // then what it removed stays: signing in, but without the notebook's key.
          const named = card !== undefined && (yield* isCard(account, card));
          const goes = !(yield* isLastWayIn(account, passkeys, named ? "all" : "none"));
          const cardGoes = goes && named;

          if (goes) {
            yield* sql`
              delete from auth_passkey where "userId" = ${account} and id = any(${passkeys}::text[])
            `;
          }

          yield* dropLogins(account, cardGoes ? "all" : "none");

          const lost = yield* KeyStore.replay(account, kept, judged, cardGoes);
          yield* sql.afterCommit(tell(gone));

          return { outcome: "applied", dropped: lost } as const;
        }),
      )
      .pipe(
        // A box that doesn't verify against its record: the re-send rolls back.
        Effect.catchTags({
          "Keys.Invalid": () => Effect.succeed({ outcome: "invalid" } as const),
        }),
      );

    outcomes.push(answer.outcome);

    if (answer.outcome !== "applied") break;
    dropped.push(...(answer.dropped ?? []));
  }

  return Keys.Resent.make({ outcomes, dropped });
});

export const handlers = Api.Rpcs.toLayer(
  Effect.gen(function* () {
    const resolver = yield* Ports.SessionResolver;
    const auth = yield* Auth.Service;

    const caller = Effect.fn("WaysIn.caller")(function* (headers: Headers.Headers) {
      const found = yield* resolver.resolve(headers);

      if (Option.isNone(found)) return yield* Keys.SignedOut.make();

      return found.value;
    });

    const removeFor = Effect.fn("WaysIn.removeFor")(function* (
      payload: Omit<Removal, "rotation"> & { readonly rotation?: Keys.Rotation | undefined },
      headers: Headers.Headers,
    ) {
      const { accountId, sessionId } = yield* caller(headers);

      const { ended, kept } = yield* remove(accountId, sessionId, {
        ...payload,
        rotation: Option.fromUndefinedOr(payload.rotation),
      });

      // After the commit, so the removed devices' sockets close once their sessions are gone.
      yield* auth.ended(ended);

      return kept;
    });

    // A failing database fails the call as a defect. `routes/Busy.ts` answers one that may go again.
    return Api.Rpcs.of({
      "WaysIn.list": Effect.fn("WaysIn.listCall")(
        function* (_, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* list(accountId, Option.some(sessionId));
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "WaysIn.remove": Effect.fn("WaysIn.removeCall")(
        function* (payload, { headers }) {
          yield* removeFor(payload, headers);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "WaysIn.removeKept": Effect.fn("WaysIn.removeKeptCall")(
        function* (payload, { headers }) {
          return Option.getOrNull(yield* removeFor(payload, headers));
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
    });
  }),
).pipe(Layer.provide([CryptoSuite.layer, Receipts.layer]));

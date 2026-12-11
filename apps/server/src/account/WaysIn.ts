/**
 * "Geräte und Schlüssel" on the server: every way into an account, and removing some of them with
 * the renewal of the root key in one transaction (ADR 0043). Only a removal that renews deletes a
 * passkey or the card, so a sign-in without the key can't strip the account of its ways back to the
 * notebook, and the renewal seals to exactly the list the student confirmed.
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
import { Auth } from "../auth/Auth.ts";
import { CardLogins } from "../auth/CardLogins.ts";
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { Deletion } from "./Deletion.ts";

export * as WaysIn from "./WaysIn.ts";

const dateTime = (date: Date | null) => (date === null ? null : DateTime.fromDateUnsafe(date));

/** The account's sessions that haven't expired, the oldest sign-in first, with `current` marked. */
export const devices = Effect.fn("WaysIn.devices")(function* (account: string, current: string) {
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
      current: row.id === current,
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

/** The account's Notfallkarte, or none while it has neither a card login nor a card wrapper. */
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
        where account_id = ${account} and method = 'code') as "lastUsed"
  `;

  if (row === undefined || (!row.signsIn && !row.wrapped)) return null;

  return Api.Card.make({ signsIn: row.signsIn, lastUsed: dateTime(row.lastUsed) });
});

/** Every way in, and the key state a renewal is built from, read in one snapshot. */
export const list = Effect.fn("WaysIn.list")(function* (account: string, current: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`set transaction isolation level repeatable read, read only`;
      const keys = yield* KeyStore.state(account);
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
        fresh: yield* FreshSignIn.isFresh(account, current),
      });
    }),
  );
});

/** What a removal names. */
export interface Removal {
  readonly sessions: ReadonlyArray<string>;
  /** By Better Auth's passkey id. */
  readonly passkeys: ReadonlyArray<string>;
  readonly card: boolean;
  readonly rotation: Option.Option<Keys.Rotation>;
}

/**
 * Whether an account without an address would keep neither a passkey nor its card's login once
 * the removal deleted `passkeys` and, when `card`, the card. Counted under the account's lock, so
 * two removals count one after the other.
 */
const isLastWayIn = Effect.fn("WaysIn.isLastWayIn")(function* (
  account: string,
  passkeys: ReadonlyArray<string>,
  card: boolean,
) {
  const sql = yield* SqlClient.SqlClient;

  if (passkeys.length === 0 && !card) return false;

  if (yield* CardLogins.hasAddress(account)) return false;

  const [left = { count: 0 }] = yield* sql<{ readonly count: number }>`
    select count(*)::int as count from auth_passkey
    where "userId" = ${account} and not (id = any(${passkeys}::text[]))
  `;

  return left.count === 0 && (card || (yield* cardOf(account))?.signsIn !== true);
});

/**
 * Removes ways in for the caller's `session`, which signed in at most `Keys.freshSignInMinutes`
 * ago, in one transaction, and answers the sessions that ended, which the caller tells the
 * resolver after the commit. The account's lock comes first, then the removal's deletes, then the
 * renewal's spaces and newest key (`KeyStore.renew`), so a refused renewal rolls everything back.
 */
export const remove = Effect.fn("WaysIn.remove")(function* (
  account: string,
  session: string,
  removal: Removal,
) {
  const sql = yield* SqlClient.SqlClient;
  const sessions = [...new Set(removal.sessions)];
  const chosen = [...new Set(removal.passkeys)];

  // A device leaves by signing out, which asks about its unsent changes first. Only a device that
  // holds the key, and so renews in the same call, removes a way back to the notebook.
  if (
    sessions.includes(session) ||
    (sessions.length === 0 && chosen.length === 0 && !removal.card) ||
    (Option.isNone(removal.rotation) && (chosen.length > 0 || removal.card))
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

      if (!(yield* FreshSignIn.isFresh(account, session))) return yield* Keys.NotFresh.make();

      // Held, so a sign-out or a passkey sign-in on Better Auth's pool waits for the removal.
      const live = yield* sql<{ readonly id: string }>`
        select id from auth_session
        where "userId" = ${account} and id = any(${sessions}::text[]) and "expiresAt" > now()
        order by id
        for update
      `;

      const found = yield* sql<{ readonly id: string }>`
        select id from auth_passkey
        where "userId" = ${account} and id = any(${chosen}::text[])
        order by id
        for update
      `;

      const cardGone = removal.card && (yield* cardOf(account)) === null;

      if (live.length !== sessions.length || found.length !== chosen.length || cardGone) {
        return yield* Api.Gone.make();
      }

      if (yield* isLastWayIn(account, chosen, removal.card)) return yield* Api.LastWayIn.make();

      const ended = yield* Deletion.endSessions(account, "deviceRemoved", Option.some(sessions));

      if (Option.isSome(removal.rotation)) {
        yield* sql`delete from auth_passkey where "userId" = ${account} and id = any(${chosen}::text[])`;

        if (removal.card) {
          yield* sql`
            delete from auth_account
            where "userId" = ${account} and "providerId" = ${CardLogins.provider}
          `;
        }

        yield* KeyStore.dropRemoved(account, removal.card);
      }

      yield* KeyStore.removed(account);

      if (Option.isSome(removal.rotation)) {
        const { record, wrappers, boxes } = removal.rotation.value;

        // Without staged cards, which end: the list shows none to keep.
        yield* KeyStore.renew(account, Keys.Rotation.make({ record, wrappers, boxes }));
      }

      return ended;
    }),
  );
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

    // A failing database fails the call as a defect, without a reason the device could act on.
    return Api.Rpcs.of({
      "WaysIn.list": Effect.fn("WaysIn.listCall")(
        function* (_, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          return yield* list(accountId, sessionId);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
      "WaysIn.remove": Effect.fn("WaysIn.removeCall")(
        function* (payload, { headers }) {
          const { accountId, sessionId } = yield* caller(headers);

          const ended = yield* remove(accountId, sessionId, {
            ...payload,
            rotation: Option.fromUndefinedOr(payload.rotation),
          });

          // After the commit, so the removed devices' sockets close once their sessions are gone.
          yield* auth.ended(ended);
        },
        Effect.catchTags({ SqlError: Effect.die }),
      ),
    });
  }),
).pipe(Layer.provide(CryptoSuite.layer));

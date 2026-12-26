import { describe, expect, layer } from "@effect/vitest";
import { Devices } from "@stu/api/Devices";
import { Keys } from "@stu/api/Keys";
import { WaysIn as Api } from "@stu/api/WaysIn";
import { AccountKey, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CardLogins } from "../auth/CardLogins.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { AccountLock } from "./AccountLock.ts";
import { Deletion } from "./Deletion.ts";
import { WaysIn } from "./WaysIn.ts";

const {
  cardFrom,
  device,
  firstDevice,
  loginOf,
  passkey,
  renewal,
  sealedNotebook,
  passkeyRow,
  secret,
  signedIn,
  withoutAddress,
} = KeyStoreTesting;

/** The password of an account with an address, as Better Auth keeps it. */
const passwordRow = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_account (id, "accountId", "providerId", "userId", password)
      values (${`${account}-password`}, ${account}, 'credential', ${account}, 'hash')
    `,
  );

/** An account with its first generation published from `browser`, a session a moment old. */
const keyed = (account: string, fill: number, address = true) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (address) {
      yield* SchoolTesting.account(account);
      yield* passwordRow(account);
    } else yield* withoutAddress(account);

    const first = yield* firstDevice(account, fill);
    const browser = yield* signedIn(account, 0);
    const publish = Option.some({ wrapper: first.device, session: browser });
    yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));

    const add = (session: string, wrapper: Keys.Sealed, login = Option.none<string>()) =>
      KeyStore.addWrapper(account, session, wrapper, login);

    return { ...first, browser, add };
  });

/** What a device renewing from `listed` sends, leaving out the wrappers `left`. */
const keeping = (
  first: { readonly keys: AccountKey.Keys; readonly record: AccountKey.Record },
  listed: ReadonlyArray<Keys.Listed>,
  left: ReadonlyArray<string>,
  notebooks: Parameters<typeof renewal>[3] = [],
) =>
  renewal(
    first.keys,
    first.record,
    listed.filter(({ statement }) => !left.includes(statement.id)),
    notebooks,
  );

const ids = (rows: ReadonlyArray<{ readonly id: string }>) => rows.map(({ id }) => id);

const wrapperIds = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from key_wrapper where account_id = ${account} order by id
    `,
  ).pipe(Effect.map(ids));

const passkeyIds = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from auth_passkey where "userId" = ${account} order by id
    `,
  ).pipe(Effect.map(ids));

const sessionIds = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from auth_session where "userId" = ${account} order by id
    `,
  ).pipe(Effect.map(ids));

/** Whether each wrapper of `credentialId` opened by the PRF output `fill` gives `record`'s key. */
const opens = (account: string, credentialId: string, fill: number, record: AccountKey.Record) =>
  Effect.gen(function* () {
    const found = yield* KeyStoreTesting.fetchSeals(account, Keys.Passkey.make({ credentialId }));

    return yield* Effect.forEach(
      found.wrappers,
      ({ statement, seal }) =>
        Effect.map(
          Wrapper.recover("prf", secret(fill), account, statement, seal, found.records),
          (keys) => AccountKey.matches(keys, record),
        ),
      { concurrency: 1 },
    );
  });

const keyEpoch = (space: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly keyEpoch: number }>`
      select key_epoch as "keyEpoch" from space where id = ${space}
    `,
  ).pipe(Effect.map(([row]) => row?.keyEpoch));

const isInvalid = Schema.is(Keys.Invalid);

/** "removed", or the refusal's tag with `Keys.Invalid`'s reason. */
const outcome = <A, E extends { readonly _tag: string }, R>(attempt: Effect.Effect<A, E, R>) =>
  attempt.pipe(
    Effect.as("removed"),
    Effect.catch((error) =>
      Effect.succeed(isInvalid(error) ? `${error._tag} ${error.reason}` : error._tag),
    ),
  );

/** What each of two attempts answered, or why it failed (`DatabaseTesting.settled`). */
const bothSettled = <
  A,
  E extends { readonly _tag: string },
  B,
  F extends { readonly _tag: string },
>([one, other]: readonly [Exit.Exit<A, E>, Exit.Exit<B, F>]) => [
  DatabaseTesting.settled(one),
  DatabaseTesting.settled(other),
];

/** `WaysIn.remove` of nothing but what `removal` names. */
const removing = (account: string, session: string, removal: Partial<WaysIn.Removal>) =>
  WaysIn.remove(account, session, {
    sessions: removal.sessions ?? [],
    passkeys: removal.passkeys ?? [],
    card: removal.card ?? false,
    unconfirmed: removal.unconfirmed,
    rotation: removal.rotation ?? Option.none(),
  });

/**
 * `WaysIn.remove` and `removeKept` as the app one release back knows them, copied, so a change to
 * what they send or answer that the release before can't read fails here.
 */
const releasedRemoval = {
  sessions: Schema.Array(Schema.String),
  passkeys: Schema.Array(Schema.String),
  card: Schema.Boolean,
  rotation: Schema.optional(Keys.Rotation),
};

const releasedErrors = Schema.Union([
  Keys.SignedOut,
  Keys.NotFresh,
  Keys.Invalid,
  Keys.Stale,
  Devices.DemoAccount,
  Api.Gone,
  Api.LastWayIn,
]);

const released = RpcGroup.make(
  Rpc.make("WaysIn.remove", { payload: releasedRemoval, error: releasedErrors }),
  Rpc.make("WaysIn.removeKept", {
    payload: releasedRemoval,
    success: Schema.NullOr(Keys.Kept),
    error: releasedErrors,
  }),
);

/** The server's answer to `tag` as JSON, read back as the app one release back reads it. */
const readByReleased = (
  tag: "WaysIn.remove" | "WaysIn.removeKept",
  answer: Exit.Exit<unknown, unknown>,
) =>
  Effect.gen(function* () {
    const sent = Api.Rpcs.requests.get(tag);
    const read = released.requests.get(tag);

    if (sent === undefined || read === undefined) return yield* Effect.die(`${tag} is missing`);

    const json = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(Rpc.exitSchema(sent)))(
      answer,
    );

    return yield* Schema.decodeEffect(Schema.toCodecJson(Rpc.exitSchema(read)))(json);
  });

/** `WaysIn.resend`, with the sessions it told of. */
const resending = Effect.fnUntraced(function* (
  account: string,
  session: string,
  operations: ReadonlyArray<Keys.Kept>,
) {
  const told = yield* Ref.make<ReadonlyArray<string>>([]);

  const resent = yield* WaysIn.resend(account, session, operations, (ended) =>
    Ref.update(told, (all) => [...all, ...ended]),
  );

  return { resent, ended: yield* Ref.get(told) };
});

describe.skipIf((Postgres18.socket ?? null) === null)("WaysIn on PostgreSQL 18", () => {
  layer(
    Layer.mergeAll(
      SchoolTesting.database,
      TestCrypto.layer("WaysIn.test"),
      KeyStoreTesting.receipts,
    ),
  )((it) => {
    // Path A0 (recovery-freshness.md): Lena's phone is lost, and whoever has it added a passkey and
    // a Notfallkarte from it. Her browser removes the phone with both and renews in one call.
    it.effect(
      "lists every way in, and removes a lost phone with the passkey and the card it added while renewing to exactly what stays",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const lena = yield* keyed("lena", 10);
          const phone = yield* signedIn("lena", 1);
          yield* passkeyRow("lena", "pk-own", "cred-own");
          yield* lena.add(lena.browser, yield* passkey("lena-prf-own", "cred-own", 11, lena.keys));
          yield* lena.add(phone, yield* device("lena-phone", 12, lena.keys));
          yield* passkeyRow("lena", "pk-thief", "cred-thief");
          yield* lena.add(phone, yield* passkey("lena-prf-thief", "cred-thief", 13, lena.keys));
          yield* lena.add(phone, yield* cardFrom("lena-card", 14, lena.keys));
          const notebook = yield* sealedNotebook("lena", lena.keys, lena.record);
          // The card she had before this one opened the notebook, which says nothing about this one.
          yield* sql`
            insert into recovery_event (account_id, kind, method, at)
            values ('lena', 'sealsFetched', 'code', now() - interval '2 days')
          `;
          const unused = yield* WaysIn.list("lena", Option.some(lena.browser));
          // A new device opened the notebook with her own passkey and with the card once.
          yield* KeyStoreTesting.fetchSeals(
            "lena",
            Keys.Passkey.make({ credentialId: "cred-own" }),
          );
          yield* KeyStoreTesting.fetchSeals("lena", Keys.RecoveryCode.make({}));

          const listed = yield* WaysIn.list("lena", Option.some(lena.browser));

          // The app one release back seals to her own passkey's link too.
          const renewed = yield* keeping(
            lena,
            listed.keys.wrappers,
            ["lena-phone", "lena-prf-thief", "lena-card"],
            [notebook],
          );

          const { ended } = yield* removing("lena", lena.browser, {
            sessions: [phone],
            passkeys: ["pk-thief"],
            card: true,
            rotation: Option.some(renewed.rotation),
          });

          const seals = yield* sql<{ readonly wrapper: string; readonly generation: number }>`
            select wrapper_id as wrapper, generation from key_wrapper_seal
            where account_id = 'lena' order by wrapper_id
          `;

          const [retired] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from retired_card where account_id = 'lena'
          `;

          expect({
            unused: unused.card?.lastUsed,
            listed: {
              devices: listed.devices.map((each) => [each.id, each.current]),
              passkeys: listed.passkeys.map((each) => ({
                id: each.id,
                credentialId: each.credentialId,
                aaguid: each.aaguid,
                provider: each.provider,
                transports: each.transports,
                used: each.lastUsed !== null,
              })),
              card:
                listed.card === null ? null : [listed.card.signsIn, listed.card.lastUsed !== null],
              added: listed.added.map((each) => [each.wrapperId, each.session]),
              renewal: listed.keys.renewal,
              fresh: listed.fresh,
            },
            ended,
            why: yield* Deletion.endedBy(phone),
            passkeys: yield* passkeyIds("lena"),
            seals,
            retired: retired?.count,
            due: yield* KeyStore.renewalDue("lena"),
            keyEpoch: yield* keyEpoch(notebook.space),
            own: yield* opens("lena", "cred-own", 11, renewed.record),
          }).toEqual({
            unused: null,
            listed: {
              devices: [
                [phone, false],
                [lena.browser, true],
              ],
              passkeys: ["own", "thief"].map((who) => ({
                id: `pk-${who}`,
                credentialId: `cred-${who}`,
                aaguid: "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4",
                provider: "Google Password Manager",
                transports: ["internal", "hybrid"],
                used: who === "own",
              })),
              card: [false, true],
              added: [
                ["lena-device", lena.browser],
                ["lena-prf-own", lena.browser],
                ["lena-phone", phone],
                ["lena-prf-thief", phone],
                ["lena-card", phone],
              ],
              renewal: false,
              fresh: true,
            },
            ended: [phone],
            why: Option.some("deviceRemoved"),
            passkeys: ["pk-own"],
            seals: [{ wrapper: "lena-device", generation: 1 }],
            retired: 1,
            due: false,
            keyEpoch: 1,
            own: [],
          });
        }),
    );

    // A passkey link's credential id is the device's word, so the server can't tell which passkey a
    // link's key came from. The passkey stays, and its use after the renewal links it again.
    it.effect(
      "a removal that renews keeps no passkey link, whichever device made it, and a passkey used after it opens the new key",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const mia = yield* keyed("mia", 20);
          const phone = yield* signedIn("mia", 1);
          const replaced = yield* signedIn("mia", 2);
          yield* passkeyRow("mia", "mia-pk", "cred");
          yield* mia.add(mia.browser, yield* passkey("mia-prf", "cred", 21, mia.keys));
          yield* mia.add(mia.browser, yield* passkey("mia-prf-2", "cred", 25, mia.keys));
          // "Kurz bestätigen" replaced the session that linked the passkey on another device.
          yield* mia.add(replaced, yield* passkey("mia-prf-replaced", "cred", 22, mia.keys));
          yield* sql`delete from auth_session where id = ${replaced}`;
          yield* mia.add(phone, yield* passkey("mia-prf-phone", "cred", 23, mia.keys));
          // Adding this one never gave an output, so it only ever signed in.
          yield* passkeyRow("mia", "mia-pk-signs-in", "cred-signs-in");
          const listed = yield* WaysIn.list("mia", Option.some(mia.browser));

          // As this release sends it: no link. The one before seals to those of live sessions.
          const { rotation, record, next } = yield* keeping(mia, listed.keys.wrappers, [
            "mia-prf",
            "mia-prf-replaced",
            "mia-prf-phone",
          ]);

          yield* removing("mia", mia.browser, {
            sessions: [phone],
            rotation: Option.some(rotation),
          });

          const outputs = Effect.forEach([21, 25], (fill) => opens("mia", "cred", fill, record), {
            concurrency: 1,
          });

          const waits = Effect.map(WaysIn.list("mia", Option.none()), (now) => ({
            passkeys: now.passkeys.flatMap((each) =>
              each.linkDroppedAt === null ? [] : [each.id],
            ),
            any: now.keys.droppedLink,
          }));

          const after = {
            wrappers: yield* wrapperIds("mia"),
            opens: yield* outputs,
            waits: yield* waits,
          };

          yield* KeyStore.addWrapper(
            "mia",
            mia.browser,
            yield* passkey("mia-prf-again", "cred", 21, next),
            Option.none(),
          );

          expect({
            listed: listed.keys.wrappers.map(({ statement }) => statement.id),
            after,
            passkeys: yield* passkeyIds("mia"),
            used: yield* opens("mia", "cred", 21, record),
            waits: yield* waits,
          }).toEqual({
            listed: ["mia-device", "mia-prf", "mia-prf-2", "mia-prf-replaced", "mia-prf-phone"],
            after: {
              wrappers: ["mia-device"],
              opens: [[], []],
              waits: { passkeys: ["mia-pk"], any: true },
            },
            passkeys: ["mia-pk", "mia-pk-signs-in"],
            used: [true],
            waits: { passkeys: [], any: false },
          });
        }),
    );

    // M5.36: Eva's browser refused the server's chain and reconnected with her card. It shows her
    // every way in, she keeps them all, and it renews without removing anything.
    it.effect(
      "a removal that names nothing renews with its rotation, seals to every device and the card the student kept and ends nothing",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const eva = yield* keyed("eva", 100);
          const tablet = yield* signedIn("eva", 1);
          yield* eva.add(tablet, yield* device("eva-tablet", 101, eva.keys));
          yield* passkeyRow("eva", "eva-pk", "cred");
          yield* eva.add(tablet, yield* passkey("eva-prf", "cred", 102, eva.keys));
          yield* eva.add(eva.browser, yield* cardFrom("eva-card", 104, eva.keys));
          const notebook = yield* sealedNotebook("eva", eva.keys, eva.record);
          const before = yield* WaysIn.list("eva", Option.some(eva.browser));

          const renewed = yield* keeping(eva, before.keys.wrappers, ["eva-prf"], [notebook]);

          // A renewal due holds every sealed write, so a refused one must leave none behind.
          const leftOut = yield* keeping(eva, before.keys.wrappers, ["eva-prf", "eva-tablet"]);

          const refused = {
            answer: yield* outcome(
              removing("eva", eva.browser, { rotation: Option.some(leftOut.rotation) }),
            ),
            due: yield* KeyStore.renewalDue("eva"),
            wrappers: yield* wrapperIds("eva"),
          };

          const { ended, kept } = yield* removing("eva", eva.browser, {
            rotation: Option.some(renewed.rotation),
          });

          const after = yield* WaysIn.list("eva", Option.some(eva.browser));

          const seals = yield* sql<{ readonly wrapper: string; readonly generation: number }>`
            select wrapper_id as wrapper, generation from key_wrapper_seal
            where account_id = 'eva' order by wrapper_id
          `;

          expect({
            refused,
            ended,
            kept: Option.map(kept, (each) => each.ended),
            generations: after.keys.records.map((record) => record.generation),
            renewal: after.keys.renewal,
            listed: after.keys.wrappers.map(({ statement }) => statement.id),
            seals,
            sessions: yield* sessionIds("eva"),
            passkeys: yield* passkeyIds("eva"),
            keyEpoch: yield* keyEpoch(notebook.space),
            opens: yield* opens("eva", "cred", 102, renewed.record),
          }).toEqual({
            refused: {
              answer: "Keys.Stale",
              due: false,
              wrappers: ["eva-card", "eva-device", "eva-prf", "eva-tablet"],
            },
            ended: [],
            kept: Option.some(Keys.Ended.make({ sessions: [], passkeys: [] })),
            generations: [0, 1],
            renewal: false,
            listed: ["eva-device", "eva-tablet", "eva-card"],
            seals: [
              { wrapper: "eva-card", generation: 1 },
              { wrapper: "eva-device", generation: 1 },
              { wrapper: "eva-tablet", generation: 1 },
            ],
            sessions: [eva.browser, tablet],
            passkeys: ["eva-pk"],
            keyEpoch: 1,
            opens: [],
          });
        }),
    );

    // The release before never sends a removal of nothing. This guards that it reads every answer
    // to one, should the definitions change.
    it.effect("the app one release back reads the answers to a removal that names nothing", () =>
      Effect.gen(function* () {
        const tom = yield* keyed("tom", 120);
        const { wrappers } = yield* KeyStore.state("tom", Option.some(tom.browser));
        const renewed = yield* keeping(tom, wrappers, []);
        const refused = yield* Effect.exit(removing("tom", tom.browser, {}));

        const { kept } = yield* removing("tom", tom.browser, {
          rotation: Option.some(renewed.rotation),
        });

        const read = {
          refused: yield* readByReleased("WaysIn.remove", refused),
          kept: yield* readByReleased("WaysIn.removeKept", Exit.succeed(Option.getOrNull(kept))),
        };

        const readKept = yield* read.kept;

        expect({
          refused: yield* outcome(read.refused),
          kept: [readKept?.receipt, readKept?.rotation.record.generation, readKept?.ended],
        }).toEqual({
          refused: "Keys.Invalid removal",
          kept: [
            Option.getOrNull(kept)?.receipt,
            1,
            Keys.Ended.make({ sessions: [], passkeys: [] }),
          ],
        });
      }),
    );

    // ADR 0043: a sign-in without the key, which may be a thief's, removes devices only.
    it.effect(
      "refuses a removal of a passkey or the card without a renewal, of the asking device, or of nothing without a renewal, and changes nothing",
      () =>
        Effect.gen(function* () {
          const noa = yield* keyed("noa", 30, false);
          const card = yield* cardFrom("noa-card", 31, noa.keys);
          yield* noa.add(noa.browser, card, Option.some(loginOf(31)));
          const phone = yield* signedIn("noa", 1);
          yield* passkeyRow("noa", "noa-pk", "cred");

          const attempt = (removal: Partial<WaysIn.Removal>) =>
            outcome(removing("noa", noa.browser, removal));

          expect({
            passkey: yield* attempt({ sessions: [phone], passkeys: ["noa-pk"] }),
            card: yield* attempt({ card: true }),
            own: yield* attempt({ sessions: [noa.browser] }),
            nothing: yield* attempt({}),
            sessions: yield* sessionIds("noa"),
            passkeys: yield* passkeyIds("noa"),
            wrappers: yield* wrapperIds("noa"),
            signsIn: Option.isSome(yield* CardLogins.owner(loginOf(31))),
            due: yield* KeyStore.renewalDue("noa"),
          }).toEqual({
            passkey: "Keys.Invalid removal",
            card: "Keys.Invalid removal",
            own: "Keys.Invalid removal",
            nothing: "Keys.Invalid removal",
            sessions: [noa.browser, phone].toSorted(),
            passkeys: ["noa-pk"],
            wrappers: ["noa-card", "noa-device"],
            signsIn: true,
            due: false,
          });
        }),
    );

    it.effect(
      "removes the card of an account without an address with its login and wrappers while a passkey stays, then keeps the last passkey",
      () =>
        Effect.gen(function* () {
          const ivo = yield* keyed("ivo", 40, false);
          const card = yield* cardFrom("ivo-card", 41, ivo.keys);
          yield* ivo.add(ivo.browser, card, Option.some(loginOf(41)));
          yield* passkeyRow("ivo", "ivo-pk", "cred");
          const before = yield* KeyStore.state("ivo", Option.some(ivo.browser));
          const renewed = yield* keeping(ivo, before.wrappers, ["ivo-card"]);

          yield* removing("ivo", ivo.browser, {
            card: true,
            rotation: Option.some(renewed.rotation),
          });

          const after = yield* KeyStore.state("ivo", Option.some(ivo.browser));
          const next = yield* renewal(renewed.next, renewed.record, after.wrappers, []);

          const last = yield* outcome(
            removing("ivo", ivo.browser, {
              passkeys: ["ivo-pk"],
              rotation: Option.some(next.rotation),
            }),
          );

          expect({
            signsIn: Option.isSome(yield* CardLogins.owner(loginOf(41))),
            wrappers: yield* wrapperIds("ivo"),
            card: (yield* WaysIn.list("ivo", Option.some(ivo.browser))).card,
            last,
            passkeys: yield* passkeyIds("ivo"),
          }).toEqual({
            signsIn: false,
            wrappers: ["ivo-device"],
            card: null,
            last: "WaysIn.LastWayIn",
            passkeys: ["ivo-pk"],
          });
        }),
    );

    // "Kurz bestätigen" on Ute's laptop replaces its session while her tablet removes that laptop.
    it.effect.each([
      { account: "ute", first: "the removal" },
      { account: "udo", first: "the replacing" },
    ])("a removed device's link never moves on, with $first first", ({ account, first }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tablet = yield* keyed(account, first === "the removal" ? 230 : 235);
        const old = yield* signedIn(account, 5);
        yield* passkeyRow(account, `${account}-pk`, `${account}-cred`);
        yield* tablet.add(old, yield* device(`${account}-laptop`, 231, tablet.keys));
        yield* tablet.add(
          old,
          yield* passkey(`${account}-prf`, `${account}-cred`, 232, tablet.keys),
        );
        const { keys } = yield* WaysIn.list(account, Option.some(tablet.browser));

        const { rotation } = yield* keeping(tablet, keys.wrappers, [
          `${account}-laptop`,
          `${account}-prf`,
        ]);

        const next = yield* signedIn(account, 3);

        const remove = outcome(
          removing(account, tablet.browser, { sessions: [old], rotation: Option.some(rotation) }),
        );

        const replace = KeyStore.authSteps.sessionReplaced(account, { from: old, to: next });

        const lock = AccountLock.hold(account, "update");

        const removed = yield* first === "the removal"
          ? Effect.map(DatabaseTesting.behind(lock, remove, replace), ([one]) => one)
          : Effect.map(DatabaseTesting.behind(lock, replace, remove), ([, other]) => other);

        const links = yield* sql<{ readonly session: string }>`
          select created_by_session as session from key_wrapper
          where account_id = ${account} and id = ${`${account}-prf`}
        `;

        expect({
          removal: Exit.isSuccess(removed) ? removed.value : "failed",
          link: links.map(({ session }) => session),
        }).toEqual({ removal: "removed", link: [] });
      }),
    );

    it.effect(
      "after a password reset a card and a removal wait a day, unless a card signed in",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const jule = yield* keyed("jule", 220);
          const phone = yield* signedIn("jule", 1);

          yield* sql`
          update auth_user set "passwordResetAt" = now() - interval '23 hours' where id = 'jule'
        `;

          const both = Effect.gen(function* () {
            const { wrappers } = yield* KeyStore.state("jule", Option.none());
            const { rotation } = yield* keeping(jule, wrappers, []);
            const card = yield* cardFrom("jule-card", 222, jule.keys);

            return {
              fresh: (yield* WaysIn.list("jule", Option.some(jule.browser))).fresh,
              card: yield* outcome(
                KeyStore.newCard("jule", jule.browser, card, loginOf(222), { confirms: true }),
              ),
              removal: yield* outcome(
                removing("jule", jule.browser, {
                  sessions: [phone],
                  rotation: Option.some(rotation),
                }),
              ),
            };
          });

          const byPassword = yield* both;
          yield* sql`update auth_session set way = 'card' where id = ${jule.browser}`;

          expect({ byPassword, byCard: yield* both }).toEqual({
            byPassword: { fresh: false, card: "Keys.NotFresh", removal: "Keys.NotFresh" },
            // The rotation was made before the card, which it has to keep.
            byCard: { fresh: true, card: "removed", removal: "Keys.Stale" },
          });
        }),
    );

    // Nobody may have the code of a card the student hasn't confirmed.
    it.effect("the last passkey stays while the account's card waits to be confirmed", () =>
      Effect.gen(function* () {
        const ilka = yield* keyed("ilka", 200, false);
        yield* passkeyRow("ilka", "ilka-pk", "ilka-cred");
        const card = yield* cardFrom("ilka-card", 202, ilka.keys);
        yield* KeyStore.newCard("ilka", ilka.browser, card, loginOf(202), { confirms: true });

        const removal = Effect.gen(function* () {
          const { wrappers } = yield* KeyStore.state("ilka", Option.none());
          const { rotation } = yield* keeping(ilka, wrappers, []);

          return yield* outcome(
            removing("ilka", ilka.browser, {
              passkeys: ["ilka-pk"],
              rotation: Option.some(rotation),
            }),
          );
        });

        const waiting = yield* removal;
        yield* KeyStore.confirmCard("ilka", ilka.browser, loginOf(202));

        expect({ waiting, confirmed: yield* removal }).toEqual({
          waiting: "WaysIn.LastWayIn",
          confirmed: "removed",
        });
      }),
    );

    // The student made a new card on the phone and closed the app. "Entfernen" on the laptop names
    // that card alone; the app one release back shows one row and removes both.
    it.effect.each([
      {
        app: "this release",
        account: "ines",
        fill: 210,
        removal: { unconfirmed: true },
        cards: ["counts", "gone"],
        again: "WaysIn.Gone",
      },
      {
        app: "the release before",
        account: "ingo",
        fill: 215,
        removal: { card: true },
        cards: ["gone", "gone"],
        again: "WaysIn.Gone",
      },
    ])(
      "removes a card that waits and keeps the one that counts, or both from $app",
      ({ account, fill, removal, cards, again }) =>
        Effect.gen(function* () {
          const student = yield* keyed(account, fill);
          const phone = yield* signedIn(account, 1);
          const [old, next] = [fill + 2, fill + 3];
          yield* student.add(student.browser, yield* cardFrom("old", old, student.keys));
          const card = yield* cardFrom("next", next, student.keys);
          yield* KeyStore.newCard(account, phone, card, loginOf(next), { confirms: true });

          const { wrappers } = yield* KeyStore.state(account, Option.none());
          const left = removal.card === true ? ["old", "next"] : ["next"];
          const { rotation } = yield* keeping(student, wrappers, left);

          const first = yield* outcome(
            removing(account, student.browser, { ...removal, rotation: Option.some(rotation) }),
          );

          expect({
            first,
            now: yield* KeyStoreTesting.cardsOf(account, [old, next]),
            again: yield* outcome(
              removing(account, student.browser, { ...removal, rotation: Option.some(rotation) }),
            ),
            // "Ich habe ihn gesichert" on the phone, a moment too late.
            phone: yield* outcome(KeyStore.confirmCard(account, phone, loginOf(next))),
          }).toEqual({
            first: "removed",
            now: { cards, dead: 0 },
            again,
            phone: "Keys.Invalid unstaged",
          });
        }),
    );

    it.effect("a link that moved to a device's new session still goes with that device", () =>
      Effect.gen(function* () {
        const tablet = yield* keyed("uwa", 240);
        const old = yield* signedIn("uwa", 5);
        yield* passkeyRow("uwa", "uwa-pk", "uwa-cred");
        yield* tablet.add(old, yield* passkey("uwa-prf", "uwa-cred", 242, tablet.keys));
        const next = yield* signedIn("uwa", 3);
        yield* KeyStore.authSteps.sessionReplaced("uwa", { from: old, to: next });
        const moved = (yield* WaysIn.list("uwa", Option.some(tablet.browser))).added;
        const { keys } = yield* WaysIn.list("uwa", Option.some(tablet.browser));
        const { rotation } = yield* keeping(tablet, keys.wrappers, ["uwa-prf"]);

        expect({
          moved: moved.find(({ wrapperId }) => wrapperId === "uwa-prf")?.session,
          removal: yield* outcome(
            removing("uwa", tablet.browser, { sessions: [next], rotation: Option.some(rotation) }),
          ),
          wrappers: yield* wrapperIds("uwa"),
        }).toEqual({ moved: next, removal: "removed", wrappers: ["uwa-device"] });
      }),
    );

    it.effect("a card that waits for its read-back moves on with the session that made it", () =>
      Effect.gen(function* () {
        const yara = yield* keyed("yara", 243);
        const old = yield* signedIn("yara", 5);
        const card = yield* cardFrom("yara-card", 244, yara.keys);

        const staged = yield* KeyStore.newCard("yara", old, card, loginOf(244), { signsIn: true });

        const next = yield* signedIn("yara", 3);
        yield* KeyStore.authSteps.sessionReplaced("yara", { from: old, to: next });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`delete from auth_session where id = ${old}`;

        expect({
          staged,
          typedBack: yield* outcome(
            Effect.asVoid(KeyStore.confirmCard("yara", next, loginOf(244))),
          ),
          wrappers: yield* wrapperIds("yara"),
        }).toEqual({
          staged: "staged",
          typedBack: "removed",
          wrappers: ["yara-card", "yara-device"],
        });
      }),
    );

    it.effect("counts an address as a way in only with its password", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const una = yield* keyed("una", 45);
        yield* passkeyRow("una", "una-pk", "cred");
        const { wrappers } = yield* KeyStore.state("una", Option.some(una.browser));
        const { rotation } = yield* keeping(una, wrappers, []);

        const remove = outcome(
          removing("una", una.browser, {
            passkeys: ["una-pk"],
            rotation: Option.some(rotation),
          }),
        );

        yield* sql`delete from auth_account where "userId" = 'una'`;
        const without = yield* remove;
        yield* passwordRow("una");

        expect([without, yield* remove]).toEqual(["WaysIn.LastWayIn", "removed"]);
      }),
    );

    // M3.11 (a): two removals of an account's last two passkeys used to both pass a plain select,
    // and lock an account without an address and without a card out. The count now runs under the
    // account's lock, after whatever held it committed.
    it.effect(
      "counts the last way in under the account's lock, after a deletion it waited for",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const ida = yield* keyed("ida", 50, false);
          yield* passkeyRow("ida", "pk-1", "cred-1");
          yield* passkeyRow("ida", "pk-2", "cred-2");
          const { wrappers } = yield* KeyStore.state("ida", Option.some(ida.browser));
          const renewed = yield* keeping(ida, wrappers, []);
          const holding = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();

          const other = yield* Effect.forkChild(
            sql.withTransaction(
              AccountLock.hold("ida", "update").pipe(
                Effect.andThen(Deferred.succeed(holding, undefined)),
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(sql`delete from auth_passkey where id = 'pk-2'`),
              ),
            ),
          );

          yield* Deferred.await(holding);

          const removal = yield* Effect.forkChild(
            outcome(
              removing("ida", ida.browser, {
                passkeys: ["pk-1"],
                rotation: Option.some(renewed.rotation),
              }),
            ),
          );

          const order = yield* Effect.raceFirst(
            Effect.as(DatabaseTesting.waiting(1), "the removal waits"),
            Effect.as(Fiber.join(removal), "the removal went ahead"),
          );

          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(other);

          expect({
            order,
            removal: yield* Fiber.join(removal),
            passkeys: yield* passkeyIds("ida"),
          }).toEqual({
            order: "the removal waits",
            removal: "WaysIn.LastWayIn",
            passkeys: ["pk-1"],
          });
        }),
    );

    it.effect(
      "rolls the whole removal back when the renewal leaves out a wrapper the server lists or names one it doesn't",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const ole = yield* keyed("ole", 60);
          const phone = yield* signedIn("ole", 1);
          yield* ole.add(phone, yield* device("ole-phone", 61, ole.keys));
          yield* passkeyRow("ole", "pk-thief", "cred-thief");
          yield* ole.add(phone, yield* passkey("ole-prf-thief", "cred-thief", 62, ole.keys));
          const notebook = yield* sealedNotebook("ole", ole.keys, ole.record);
          const { wrappers } = (yield* WaysIn.list("ole", Option.some(ole.browser))).keys;

          const attempt = (left: ReadonlyArray<string>) =>
            Effect.flatMap(keeping(ole, wrappers, left, [notebook]), ({ rotation }) =>
              outcome(
                removing("ole", ole.browser, {
                  sessions: [phone],
                  passkeys: ["pk-thief"],
                  rotation: Option.some(rotation),
                }),
              ),
            );

          const refused = {
            leftOut: yield* attempt(["ole-phone", "ole-prf-thief", "ole-device"]),
            named: yield* attempt(["ole-prf-thief"]),
          };

          const [records] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from account_key where account_id = 'ole'
          `;

          expect({
            refused,
            sessions: yield* sessionIds("ole"),
            why: yield* Deletion.endedBy(phone),
            passkeys: yield* passkeyIds("ole"),
            wrappers: yield* wrapperIds("ole"),
            due: yield* KeyStore.renewalDue("ole"),
            records: records?.count,
            keyEpoch: yield* keyEpoch(notebook.space),
          }).toEqual({
            refused: { leftOut: "Keys.Stale", named: "Keys.Stale" },
            sessions: [ole.browser, phone].toSorted(),
            why: Option.none(),
            passkeys: ["pk-thief"],
            wrappers: ["ole-device", "ole-phone", "ole-prf-thief"],
            due: false,
            records: 1,
            keyEpoch: 0,
          });
        }),
    );

    it.effect(
      "refuses what is gone, a sign-in older than ten minutes and a demo account, and removes devices alone leaving the renewal due",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const uta = yield* keyed("uta", 70);
          const phone = yield* signedIn("uta", 1);
          const old = yield* signedIn("uta", 11);
          yield* SchoolTesting.account("ben");
          const ben = yield* signedIn("ben", 0);
          yield* passkeyRow("ben", "pk-ben", "cred-ben");
          const { wrappers } = yield* KeyStore.state("uta", Option.some(uta.browser));
          const renewed = yield* keeping(uta, wrappers, []);
          const rotation = Option.some(renewed.rotation);
          yield* SchoolTesting.account("demo-uta");
          yield* sql`insert into demo_account (account_id, persona) values ('demo-uta', 'uta')`;
          const demo = yield* signedIn("demo-uta", 0);
          const tester = yield* signedIn("demo-uta", 1);

          const refused = {
            session: yield* outcome(removing("uta", uta.browser, { sessions: [ben] })),
            passkey: yield* outcome(
              removing("uta", uta.browser, { passkeys: ["pk-ben"], rotation }),
            ),
            card: yield* outcome(removing("uta", uta.browser, { card: true, rotation })),
            notFresh: yield* outcome(removing("uta", old, { sessions: [phone] })),
            nothingNotFresh: yield* outcome(removing("uta", old, { rotation })),
            demo: yield* outcome(removing("demo-uta", demo, { sessions: [tester] })),
            nothingDemo: yield* outcome(removing("demo-uta", demo, { rotation })),
          };

          const { ended } = yield* removing("uta", uta.browser, { sessions: [phone, old] });

          expect({
            refused,
            ended: ended.toSorted(),
            sessions: yield* sessionIds("uta"),
            due: yield* KeyStore.renewalDue("uta"),
            ben: [yield* sessionIds("ben"), yield* passkeyIds("ben")],
          }).toEqual({
            refused: {
              session: "WaysIn.Gone",
              passkey: "WaysIn.Gone",
              card: "WaysIn.Gone",
              notFresh: "Keys.NotFresh",
              nothingNotFresh: "Keys.NotFresh",
              demo: "Devices.DemoAccount",
              nothingDemo: "Devices.DemoAccount",
            },
            ended: [phone, old].toSorted(),
            sessions: [uta.browser],
            due: true,
            ben: [[ben], ["pk-ben"]],
          });
        }),
    );

    // Ria's phone was stolen, and she tells her school which device it was. The console removes it
    // without a sign-in of hers, so it can't touch a passkey or the card (ADR 0043).
    it.effect(
      "an operator removes the devices a student names: each wipes at its next connection, and the renewal due leaves out their key and their passkey links",
      () =>
        Effect.gen(function* () {
          const ria = yield* keyed("ria", 80);
          const phone = yield* signedIn("ria", 1);
          const laptop = yield* signedIn("ria", 2);
          yield* passkeyRow("ria", "ria-pk", "cred");
          yield* ria.add(ria.browser, yield* passkey("ria-prf", "cred", 81, ria.keys));
          yield* ria.add(phone, yield* device("ria-phone", 82, ria.keys));
          yield* ria.add(phone, yield* passkey("ria-prf-planted", "cred", 83, ria.keys));
          yield* SchoolTesting.account("bo");
          const bo = yield* signedIn("bo", 0);

          const ended = yield* WaysIn.removeDevices("ria", [phone, laptop, phone]);
          const { wrappers } = yield* KeyStore.state("ria", Option.some(ria.browser));

          expect({
            ended: ended.toSorted(),
            why: [yield* Deletion.endedBy(phone), yield* Deletion.endedBy(laptop)],
            sessions: yield* sessionIds("ria"),
            due: yield* KeyStore.renewalDue("ria"),
            listed: wrappers.map(({ statement }) => statement.id),
            passkeys: yield* passkeyIds("ria"),
            again: yield* outcome(WaysIn.removeDevices("ria", [phone])),
            others: yield* outcome(WaysIn.removeDevices("ria", [bo])),
            bos: yield* sessionIds("bo"),
          }).toEqual({
            ended: [phone, laptop].toSorted(),
            why: [Option.some("deviceRemoved"), Option.some("deviceRemoved")],
            sessions: [ria.browser],
            due: true,
            listed: ["ria-device"],
            passkeys: ["ria-pk"],
            again: "WaysIn.Gone",
            others: "WaysIn.Gone",
            bos: [bo],
          });
        }),
    );

    // The console removes the phone while the browser renews. Whichever waits for the other's lock,
    // the phone ends up removed and gets no key it didn't have.
    it.effect(
      "an operator's removal waits for a renewal under way and makes the next one due, or the renewal waits for it and is refused",
      () =>
        Effect.gen(function* () {
          const race = (account: string, fill: number, consoleFirst: boolean) =>
            Effect.gen(function* () {
              const keyedAccount = yield* keyed(account, fill);
              const phone = yield* signedIn(account, 1);
              const own = yield* device(`${account}-phone`, fill + 1, keyedAccount.keys);
              yield* keyedAccount.add(phone, own);

              // A password change made a renewal due, and the browser is about to renew.
              yield* KeyStore.removed(account);
              const browser = Option.some(keyedAccount.browser);
              const { wrappers } = yield* KeyStore.state(account, browser);
              const renewed = yield* keeping(keyedAccount, wrappers, []);

              const renewing = Effect.as(
                KeyStore.rotateKept(account, keyedAccount.browser, renewed.rotation),
                "renewed",
              );

              const removing = Effect.as(WaysIn.removeDevices(account, [phone]), "removed");

              const held = AccountLock.hold(account, "update");

              const settled = consoleFirst
                ? bothSettled(yield* DatabaseTesting.behind(held, removing, renewing))
                : bothSettled(yield* DatabaseTesting.behind(held, renewing, removing));

              return {
                settled,
                generation: (yield* KeyStore.state(account, Option.none())).records.length - 1,
                due: yield* KeyStore.renewalDue(account),
                why: yield* Deletion.endedBy(phone),
              };
            });

          expect({
            renewalFirst: yield* race("pia", 90, false),
            consoleFirst: yield* race("rob", 95, true),
          }).toEqual({
            renewalFirst: {
              settled: ["renewed", "removed"],
              generation: 1,
              due: true,
              why: Option.some("deviceRemoved"),
            },
            consoleFirst: {
              settled: ["removed", "Keys.Stale"],
              generation: 0,
              due: true,
              why: Option.some("deviceRemoved"),
            },
          });
        }),
    );

    // A reconnected browser renews keeping every way in, while the student tells their school
    // that the phone is lost and the console removes it (`accounts remove`). Both take the
    // account's lock first, so whichever comes second sees the other's commit.
    it.effect(
      "an operator's removal and a renewal that removes nothing queue on the account's lock, and the phone ends removed with a renewal due either way",
      () =>
        Effect.gen(function* () {
          const race = (account: string, fill: number, consoleFirst: boolean) =>
            Effect.gen(function* () {
              const keyedAccount = yield* keyed(account, fill);
              const phone = yield* signedIn(account, 1);
              yield* keyedAccount.add(
                phone,
                yield* device(`${account}-phone`, fill + 1, keyedAccount.keys),
              );
              const browser = Option.some(keyedAccount.browser);
              const { wrappers } = yield* KeyStore.state(account, browser);
              const renewed = yield* keeping(keyedAccount, wrappers, []);

              const renewing = Effect.as(
                removing(account, keyedAccount.browser, {
                  rotation: Option.some(renewed.rotation),
                }),
                "renewed",
              );

              const consoleRemoves = Effect.as(WaysIn.removeDevices(account, [phone]), "removed");
              const held = AccountLock.hold(account, "update");

              const settled = consoleFirst
                ? bothSettled(yield* DatabaseTesting.behind(held, consoleRemoves, renewing))
                : bothSettled(yield* DatabaseTesting.behind(held, renewing, consoleRemoves));

              return {
                settled,
                generation: (yield* KeyStore.state(account, Option.none())).records.length - 1,
                due: yield* KeyStore.renewalDue(account),
                why: yield* Deletion.endedBy(phone),
              };
            });

          expect({
            renewalFirst: yield* race("lia", 110, false),
            consoleFirst: yield* race("max", 115, true),
          }).toEqual({
            // The phone got the new key, and the renewal due leaves it out.
            renewalFirst: {
              settled: ["renewed", "removed"],
              generation: 1,
              due: true,
              why: Option.some("deviceRemoved"),
            },
            // The renewal sealed to a device the server no longer lists, and rolled back whole.
            consoleFirst: {
              settled: ["removed", "Keys.Stale"],
              generation: 0,
              due: true,
              why: Option.some("deviceRemoved"),
            },
          });
        }),
    );

    // b removed laptop X, phone P picked up that renewal, and then b removed P too. After a restore, P sends the older renewal again first. It goes, but P can't
    // renew to itself without a fresh sign-in, and b's newer renewal then removes P again.
    it.effect("a phone removed later can send an older renewal again, but renews nothing", () =>
      Effect.gen(function* () {
        const uwe = yield* keyed("uwe", 30);
        const laptop = yield* signedIn("uwe", 1);
        const phone = yield* signedIn("uwe", 31);
        yield* uwe.add(laptop, yield* device("uwe-laptop", 31, uwe.keys));
        yield* uwe.add(phone, yield* device("uwe-phone", 32, uwe.keys));
        yield* KeyStoreTesting.backup;

        const first = yield* keeping(
          uwe,
          (yield* WaysIn.list("uwe", Option.some(uwe.browser))).keys.wrappers,
          ["uwe-laptop"],
        );

        const one = yield* removing("uwe", uwe.browser, {
          sessions: [laptop],
          rotation: Option.some(first.rotation),
        });

        const second = yield* keeping(
          { keys: first.next, record: first.record },
          (yield* WaysIn.list("uwe", Option.some(uwe.browser))).keys.wrappers,
          ["uwe-phone"],
        );

        const two = yield* removing("uwe", uwe.browser, {
          sessions: [phone],
          rotation: Option.some(second.rotation),
        });

        if (Option.isNone(one.kept) || Option.isNone(two.kept)) {
          return yield* Effect.die("A removal kept no renewal");
        }

        yield* KeyStoreTesting.restore;
        // A device opened the notebook in the restored time, which neither renewal has a box for.
        yield* sealedNotebook("uwe", uwe.keys, uwe.record);

        const outOfOrder = yield* resending("uwe", uwe.browser, [two.kept.value]);
        const byPhone = yield* resending("uwe", phone, [one.kept.value]);
        const dueAfter = yield* KeyStore.renewalDue("uwe");

        const listed = (yield* WaysIn.list("uwe", Option.some(phone))).keys.wrappers;
        const toItself = yield* keeping({ keys: first.next, record: first.record }, listed, []);
        const renewByPhone = yield* outcome(KeyStore.rotateKept("uwe", phone, toItself.rotation));

        const byBrowser = yield* resending("uwe", uwe.browser, [one.kept.value, two.kept.value]);

        expect({
          outOfOrder: outOfOrder.resent.outcomes,
          byPhone: byPhone.resent.outcomes,
          dueAfter,
          renewByPhone,
          byBrowser: { outcomes: byBrowser.resent.outcomes, ended: byBrowser.ended },
          sessions: yield* sessionIds("uwe"),
        }).toEqual({
          outOfOrder: ["stale"],
          byPhone: ["applied"],
          dueAfter: true,
          renewByPhone: "Keys.NotFresh",
          byBrowser: { outcomes: ["applied", "applied"], ended: [phone] },
          sessions: [uwe.browser],
        });
      }),
    );

    // Each renewal commits on its own. The app sends the same ones again after a busy answer, without
    // asking the server first which of them went through.
    it.effect(
      "a second renewal that fails leaves the first one's sessions told, and the same call again finishes",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const kai = yield* keyed("kai", 130);
          const laptop = yield* signedIn("kai", 1);
          const phone = yield* signedIn("kai", 2);
          yield* kai.add(laptop, yield* device("kai-laptop", 131, kai.keys));
          yield* kai.add(phone, yield* device("kai-phone", 132, kai.keys));
          yield* KeyStoreTesting.backup;

          const listed = Effect.map(
            WaysIn.list("kai", Option.some(kai.browser)),
            ({ keys }) => keys.wrappers,
          );

          const first = yield* keeping(kai, yield* listed, ["kai-laptop"]);

          const one = yield* removing("kai", kai.browser, {
            sessions: [laptop],
            rotation: Option.some(first.rotation),
          });

          const second = yield* keeping({ keys: first.next, record: first.record }, yield* listed, [
            "kai-phone",
          ]);

          const two = yield* removing("kai", kai.browser, {
            sessions: [phone],
            rotation: Option.some(second.rotation),
          });

          const renewals = [one.kept, two.kept].flatMap(Option.toArray);
          yield* KeyStoreTesting.restore;

          yield* sql.unsafe(`
            create function second_fails() returns trigger language plpgsql
            as $$ begin raise exception 'the database went away'; end $$
          `);
          yield* sql.unsafe(`
            create trigger second_fails before insert on account_key for each row
            when (new.account_id = 'kai' and new.generation = 2) execute function second_fails()
          `);

          const told = yield* Ref.make<ReadonlyArray<string>>([]);

          const halfway = yield* outcome(
            WaysIn.resend("kai", kai.browser, renewals, (ended) =>
              Ref.update(told, (all) => [...all, ...ended]),
            ),
          );

          yield* sql`drop function second_fails() cascade`;
          const again = yield* resending("kai", kai.browser, renewals);

          expect({
            halfway,
            told: yield* Ref.get(told),
            again: { outcomes: again.resent.outcomes, ended: again.ended },
            generations: (yield* KeyStore.state("kai", Option.none())).records.length,
            sessions: yield* sessionIds("kai"),
          }).toEqual({
            halfway: "SqlError",
            told: [laptop],
            again: { outcomes: ["applied", "applied"], ended: [phone] },
            generations: 3,
            sessions: [kai.browser],
          });
        }),
    );

    // A renewal on the restored chain came first, with a fresh sign-in. The one the restore took back
    // forks from it, and goes nowhere.
    it.effect("a renewal sent again after another one on the restored chain is a fork", () =>
      Effect.gen(function* () {
        const vera = yield* keyed("vera", 40);
        const phone = yield* signedIn("vera", 1);
        yield* vera.add(phone, yield* device("vera-phone", 41, vera.keys));
        yield* KeyStoreTesting.backup;

        const listed = (yield* WaysIn.list("vera", Option.some(vera.browser))).keys.wrappers;
        const lost = yield* keeping(vera, listed, ["vera-phone"]);

        const { kept } = yield* removing("vera", vera.browser, {
          sessions: [phone],
          rotation: Option.some(lost.rotation),
        });

        if (Option.isNone(kept)) return yield* Effect.die("The removal kept no renewal");
        yield* KeyStoreTesting.restore;

        const other = yield* keeping(vera, listed, ["vera-phone"]);

        yield* removing("vera", vera.browser, {
          sessions: [phone],
          rotation: Option.some(other.rotation),
        });

        const resent = yield* resending("vera", vera.browser, [kept.value]);

        expect(resent.resent.outcomes).toEqual(["fork"]);
      }),
    );
  });
});

/** The basis a device reads for `space`: the epoch and signature of the account's newest box. */
const basisOf = (space: string, account: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.flatMap(
      sql<{ readonly epoch: number; readonly signature: string }>`
        select (data ->> 'keyEpoch')::int as epoch, data ->> 'signature' as signature
        from sync_row where space_id = ${space} and tbl = '_key' and data ->> 'recipient' = ${account}
        order by (data ->> 'keyEpoch')::int desc
        limit 1
      `,
      ([row]) =>
        row === undefined
          ? Effect.die(`${space} lists no box of ${account}`)
          : Effect.succeed(Keys.Basis.make({ space, ...row })),
    ),
  );

/** `rotation` with the basis of `space`. */
const withBasis = (rotation: Keys.Rotation, space: string, account: string) =>
  Effect.map(basisOf(space, account), (basis) =>
    Keys.Rotation.make({
      record: rotation.record,
      wrappers: rotation.wrappers,
      boxes: rotation.boxes,
      basis: [basis],
    }),
  );

/** The generations of the renewals still kept once the hourly job ran `days` from now. */
const keptFor = Effect.fnUntraced(function* (account: string, days: number) {
  const sql = yield* SqlClient.SqlClient;
  const [clock] = yield* sql<{ readonly now: Date }>`select now()`;

  if (clock === undefined) return yield* Effect.die("PostgreSQL has no clock");
  yield* KeyStore.forgetKept(DateTime.add(DateTime.fromDateUnsafe(clock.now), { days }));

  const rows = yield* sql<{ readonly generation: number }>`
    select generation from key_operation where account_id = ${account} order by generation
  `;

  return rows.map(({ generation }) => generation);
});

describe.skipIf((Postgres18.socket ?? null) === null)(
  "A renewal sent again after a restore",
  () => {
    layer(
      Layer.mergeAll(
        SchoolTesting.database,
        TestCrypto.layer("WaysIn.resend"),
        KeyStoreTesting.receipts,
      ),
    )((it) => {
      // Path A0 again, and the server comes back from a backup taken before the removal (M5.35). The
      // phone is signed in again with its passkey and card, until Lena's browser sends it again.
      it.effect("a removal a restore took back goes again, once, and only with its receipt", () =>
        Effect.gen(function* () {
          const lena = yield* keyed("lena", 10);
          const phone = yield* signedIn("lena", 1);
          yield* passkeyRow("lena", "pk-thief", "cred-thief");
          yield* lena.add(phone, yield* device("lena-phone", 12, lena.keys));
          yield* lena.add(phone, yield* passkey("lena-prf-thief", "cred-thief", 13, lena.keys));
          yield* lena.add(phone, yield* cardFrom("lena-card", 14, lena.keys));
          const notebook = yield* sealedNotebook("lena", lena.keys, lena.record);
          yield* KeyStoreTesting.backup;

          const listed = yield* WaysIn.list("lena", Option.some(lena.browser));
          const left = ["lena-phone", "lena-prf-thief", "lena-card"];
          const renewed = yield* keeping(lena, listed.keys.wrappers, left, [notebook]);

          const { kept } = yield* removing("lena", lena.browser, {
            sessions: [phone],
            passkeys: ["pk-thief"],
            card: true,
            rotation: Option.some(yield* withBasis(renewed.rotation, notebook.space, "lena")),
          });

          if (Option.isNone(kept)) return yield* Effect.die("The removal kept no renewal");
          yield* KeyStoreTesting.restore;

          const restored = {
            sessions: yield* sessionIds("lena"),
            passkeys: yield* passkeyIds("lena"),
            quarantined: yield* KeyStore.quarantined,
          };

          // Lena makes a new card in the time the restore took back, which the renewal never saw.
          yield* lena.add(lena.browser, yield* cardFrom("lena-card-new", 15, lena.keys));
          const first = yield* resending("lena", lena.browser, [kept.value]);
          const again = yield* resending("lena", lena.browser, [kept.value]);

          const forged = yield* resending("lena", lena.browser, [
            Keys.Kept.make({
              rotation: kept.value.rotation,
              ended: kept.value.ended,
              receipt: "not the server's",
            }),
          ]);

          expect({
            restored,
            first: {
              outcomes: first.resent.outcomes,
              dropped: first.resent.dropped.toSorted(),
              ended: first.ended,
            },
            again: { outcomes: again.resent.outcomes, ended: again.ended },
            forged: forged.resent.outcomes,
            sessions: yield* sessionIds("lena"),
            why: yield* Deletion.endedBy(phone),
            passkeys: yield* passkeyIds("lena"),
            wrappers: yield* wrapperIds("lena"),
            droppedCard: (yield* KeyStore.state("lena", Option.some(lena.browser))).droppedCard,
            keyEpoch: yield* keyEpoch(notebook.space),
            due: yield* KeyStore.renewalDue("lena"),
            quarantined: yield* KeyStore.quarantined,
          }).toEqual({
            restored: {
              sessions: [lena.browser, phone],
              passkeys: ["pk-thief"],
              quarantined: true,
            },
            first: {
              outcomes: ["applied"],
              dropped: ["lena-card-new", "lena-phone", "lena-prf-thief"],
              ended: [phone],
            },
            again: { outcomes: ["applied"], ended: [] },
            forged: ["invalid"],
            sessions: [lena.browser],
            why: Option.some("deviceRemoved"),
            passkeys: [],
            wrappers: ["lena-device"],
            droppedCard: true,
            keyEpoch: 1,
            // The new card retired the old one, which makes a renewal due, as in the restored time.
            due: true,
            // A re-send lifts no quarantine: a phone removed later may send an older one.
            quarantined: true,
          });
        }),
      );

      // The first card was lost, so the student replaced it, and the restore takes the new one back.
      // The app then says that the old one may count again, and that only the next new one will.
      it.effect.each([
        { account: "uli", fill: 100, sentAgain: false },
        { account: "eva", fill: 105, sentAgain: true },
      ])(
        "a restore brings a replaced card back until the next new one, renewal sent again: $sentAgain",
        ({ account, fill, sentAgain }) =>
          Effect.gen(function* () {
            yield* KeyStoreTesting.neverRestored;
            const first = yield* keyed(account, fill, false);
            const cards = { old: fill + 1, lost: fill + 2, next: fill + 3 };

            /** Whether each card signs in, and whether it opens the notebook's key. */
            const working = Effect.gen(function* () {
              const seals = yield* KeyStoreTesting.fetchSeals(account, Keys.RecoveryCode.make({}));

              const one = Effect.fnUntraced(function* (card: number) {
                const opened = yield* Effect.forEach(
                  seals.wrappers,
                  ({ statement, seal }) =>
                    Effect.exit(
                      Wrapper.recover(
                        "code",
                        secret(card, 16),
                        account,
                        statement,
                        seal,
                        seals.records,
                      ),
                    ),
                  { concurrency: 1 },
                );

                return {
                  signsIn: Option.isSome(yield* CardLogins.owner(loginOf(card))),
                  opens: opened.some(Exit.isSuccess),
                };
              });

              return {
                old: yield* one(cards.old),
                lost: yield* one(cards.lost),
                next: yield* one(cards.next),
                dropped: (yield* KeyStore.state(account, Option.none())).droppedCard,
              };
            });

            const replace = Effect.fnUntraced(function* (card: number, keys: AccountKey.Keys) {
              const wrapper = yield* cardFrom(`${account}-${card}`, card, keys);

              const made = yield* KeyStore.newCard(account, first.browser, wrapper, loginOf(card), {
                confirms: true,
              });

              yield* KeyStore.confirmCard(account, first.browser, loginOf(card));

              return made;
            });

            yield* first.add(
              first.browser,
              yield* cardFrom(`${account}-${cards.old}`, cards.old, first.keys),
              Option.some(loginOf(cards.old)),
            );
            yield* KeyStoreTesting.backup;
            yield* replace(cards.lost, first.keys);
            const { wrappers } = yield* KeyStore.state(account, Option.none());
            const renewed = yield* keeping(first, wrappers, []);
            const kept = yield* KeyStore.rotateKept(account, first.browser, renewed.rotation);
            const before = yield* working;
            yield* KeyStoreTesting.restore;

            if (sentAgain) yield* resending(account, first.browser, [kept]);
            const restored = yield* working;
            // Without its wrapper too, the old card's login may be a finder's, so the next card waits
            // for its read-back.
            const made = yield* replace(cards.next, sentAgain ? renewed.next : first.keys);

            const works = { signsIn: true, opens: true };
            const gone = { signsIn: false, opens: false };

            const after = yield* working;
            // Weeks later the student removes that card, which no restore did.
            yield* KeyStore.retireCards(account, "all");
            const { droppedCard } = yield* KeyStore.state(account, Option.none());

            expect({ before, restored, made, after, droppedCard }).toEqual({
              made: "staged",
              before: { old: gone, lost: works, next: gone, dropped: false },
              // The renewal sent again kept no seal for the old card, whose login stays.
              restored: {
                old: { signsIn: true, opens: !sentAgain },
                lost: gone,
                next: gone,
                dropped: sentAgain,
              },
              after: { old: gone, lost: gone, next: works, dropped: false },
              droppedCard: false,
            });
          }),
      );

      // The card's login came back with the restore. Without its wrapper it would sign in, count as
      // the account's card and let the last passkey go.
      it.effect("a waiting card removed before a restore goes again with its login", () =>
        Effect.gen(function* () {
          yield* KeyStoreTesting.neverRestored;
          const kai = yield* keyed("kaya", 120, false);
          yield* passkeyRow("kaya", "kaya-pk", "kaya-cred");
          const card = yield* cardFrom("next", 122, kai.keys);
          yield* KeyStore.newCard("kaya", kai.browser, card, loginOf(122), { confirms: true });
          yield* KeyStoreTesting.backup;
          const { wrappers } = yield* KeyStore.state("kaya", Option.none());
          const { rotation } = yield* keeping(kai, wrappers, ["next"]);

          const { kept } = yield* removing("kaya", kai.browser, {
            unconfirmed: true,
            rotation: Option.some(rotation),
          });

          if (Option.isNone(kept)) return yield* Effect.die("The removal kept no renewal");
          yield* KeyStoreTesting.restore;
          const { resent } = yield* resending("kaya", kai.browser, [kept.value]);
          const list = yield* WaysIn.list("kaya", Option.some(kai.browser));

          expect({
            resent: resent.outcomes,
            signsIn: Option.isSome(yield* CardLogins.owner(loginOf(122))),
            card: list.card,
            droppedCard: list.keys.droppedCard,
          }).toEqual({ resent: ["applied"], signsIn: false, card: null, droppedCard: false });
        }),
      );

      // The student made a new card, removed a lost phone, and only then confirmed the card. The
      // backup is from before the removal, whose renewal the browser sends again. A phone of the
      // release before may have made that renewal: it names no staged cards.
      it.effect.each([
        { account: "finn", fill: 110, app: "this release" },
        { account: "fritz", fill: 115, app: "the release before" },
      ])(
        "a renewal made while a card waits keeps both cards, also sent again after a restore, from $app",
        ({ account, fill, app }) =>
          Effect.gen(function* () {
            yield* KeyStoreTesting.neverRestored;
            const student = yield* keyed(account, fill);
            const phone = yield* signedIn(account, 1);
            const [old, next] = [fill + 2, fill + 3];
            yield* student.add(student.browser, yield* cardFrom("old", old, student.keys));
            const card = yield* cardFrom("next", next, student.keys);

            yield* KeyStore.newCard(account, student.browser, card, loginOf(next), {
              confirms: true,
            });
            yield* KeyStoreTesting.backup;

            const { wrappers } = yield* KeyStore.state(account, Option.none());
            const { rotation } = yield* keeping(student, wrappers, []);
            const { record, boxes } = rotation;

            const { kept } = yield* removing(account, student.browser, {
              sessions: [phone],
              rotation: Option.some(
                app === "this release"
                  ? rotation
                  : Keys.Rotation.make({ record, wrappers: rotation.wrappers, boxes }),
              ),
            });

            if (Option.isNone(kept)) return yield* Effect.die("The removal kept no renewal");
            const renewed = yield* KeyStoreTesting.cardsOf(account, [old, next]);
            const confirm = outcome(KeyStore.confirmCard(account, student.browser, loginOf(next)));
            const said = yield* confirm;
            const confirmed = yield* KeyStoreTesting.cardsOf(account, [old, next]);
            yield* KeyStoreTesting.restore;
            const { resent } = yield* resending(account, student.browser, [kept.value]);
            const restored = yield* KeyStoreTesting.cardsOf(account, [old, next]);
            const saidAgain = yield* confirm;

            const both = { cards: ["counts", "opens"], dead: 0 };
            const next1 = { cards: ["gone", "counts"], dead: 0 };

            expect({
              renewed,
              said,
              confirmed,
              resent: resent.outcomes,
              restored,
              saidAgain,
              after: yield* KeyStoreTesting.cardsOf(account, [old, next]),
            }).toEqual({
              renewed: both,
              said: "removed",
              confirmed: next1,
              resent: ["applied"],
              // The restore took the student's word back too, and the old card opens until it's said
              // again.
              restored: both,
              saidAgain: "removed",
              after: next1,
            });
          }),
      );

      // The backup has a renewal due and the phone Zoe removed after it. She signs in on her browser
      // for another reason, and its next key step renews on its own, sealing to every way in the
      // server lists.
      it.effect("after a restore, no renewal seals to a phone the student hasn't seen again", () =>
        Effect.gen(function* () {
          const zoe = yield* keyed("zoe", 90);
          const phone = yield* signedIn("zoe", 1);
          yield* zoe.add(phone, yield* device("zoe-phone", 91, zoe.keys));
          yield* KeyStore.removed("zoe", ["an earlier laptop"]);
          yield* KeyStoreTesting.backup;
          yield* removing("zoe", zoe.browser, { sessions: [phone] });
          const lastHeartbeat = DateTime.makeUnsafe("2026-12-23T22:44:00Z");
          yield* KeyStoreTesting.restoreUntil(Option.some(lastHeartbeat));

          const { keys, fresh } = yield* WaysIn.list("zoe", Option.some(zoe.browser));
          const { rotation } = yield* keeping(zoe, keys.wrappers, []);
          const automatic = yield* outcome(KeyStore.rotateKept("zoe", zoe.browser, rotation));

          expect({
            fresh,
            restoredTo: keys.restoredTo,
            phoneListed: keys.wrappers.some(({ statement }) => statement.id === "zoe-phone"),
            automatic,
            phoneHolds: Option.map(
              yield* KeyStore.ownSeal("zoe", phone),
              ({ seal }) => seal.generation,
            ),
          }).toEqual({
            fresh: true,
            restoredTo: lastHeartbeat,
            phoneListed: true,
            automatic: "Keys.NotFresh",
            phoneHolds: Option.some(0),
          });
        }),
      );

      // The notebook had no key at the backup, and a device opened it again in the time the restore
      // took back. The renewal sent again can't open its next epoch, so one is due, which an old
      // client without a basis can't make. Before that, a renewal due waits for a fresh sign-in.
      it.effect("a re-send whose box the restored server doesn't list leaves a renewal due", () =>
        Effect.gen(function* () {
          const ina = yield* keyed("ina", 20);
          const phone = yield* signedIn("ina", 1);
          const laptop = yield* signedIn("ina", 30);
          yield* ina.add(phone, yield* device("ina-phone", 21, ina.keys));
          yield* KeyStoreTesting.backup;

          const before = yield* sealedNotebook("ina", ina.keys, ina.record);
          const listed = yield* WaysIn.list("ina", Option.some(ina.browser));
          const renewed = yield* keeping(ina, listed.keys.wrappers, ["ina-phone"], [before]);

          const { kept } = yield* removing("ina", ina.browser, {
            sessions: [phone],
            rotation: Option.some(yield* withBasis(renewed.rotation, before.space, "ina")),
          });

          if (Option.isNone(kept)) return yield* Effect.die("The removal kept no renewal");
          yield* KeyStoreTesting.restore;
          const reopened = yield* sealedNotebook("ina", ina.keys, ina.record);

          // A renewal the backup had due, as from another removal, which a stale laptop would make.
          yield* KeyStore.removed("ina");
          const automatic = yield* outcome(KeyStore.rotateKept("ina", laptop, renewed.rotation));
          const old = yield* outcome(KeyStore.rotate("ina", laptop, renewed.rotation));
          // Ina just signed in on her browser, but she reviewed nothing.
          const fresh = yield* outcome(KeyStore.rotateKept("ina", ina.browser, renewed.rotation));

          const resent = yield* resending("ina", ina.browser, [kept.value]);

          const newer = yield* keeping(
            { keys: renewed.next, record: renewed.record },
            (yield* WaysIn.list("ina", Option.some(ina.browser))).keys.wrappers,
            [],
            [reopened],
          );

          const reviewed = (rotation: Keys.Rotation) =>
            outcome(removing("ina", ina.browser, { rotation: Option.some(rotation) }));

          const withoutBasis = yield* reviewed(newer.rotation);
          const withIt = yield* reviewed(yield* withBasis(newer.rotation, reopened.space, "ina"));

          expect({
            automatic,
            old,
            fresh,
            resent: resent.resent.outcomes,
            withoutBasis,
            withIt,
            keyEpoch: yield* keyEpoch(reopened.space),
            due: yield* KeyStore.renewalDue("ina"),
          }).toEqual({
            automatic: "Keys.NotFresh",
            old: "Keys.Stale",
            fresh: "Keys.NotFresh",
            resent: ["applied"],
            withoutBasis: "Keys.Stale",
            withIt: "removed",
            keyEpoch: 1,
            due: false,
          });
        }),
      );

      // The student confirmed on her only device after the restore, so its wrapper is newer than the
      // renewal it sends again, which drops it. Turned away, no device could renew what stays due.
      it.effect(
        "the device that sends a renewal again may add its key while the next one is due",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const una = yield* keyed("una-again", 130);
            const phone = yield* signedIn("una-again", 1);
            yield* una.add(phone, yield* device("una-phone", 131, una.keys));
            yield* KeyStoreTesting.backup;
            const before = yield* sealedNotebook("una-again", una.keys, una.record);
            const listed = yield* WaysIn.list("una-again", Option.some(una.browser));
            const renewed = yield* keeping(una, listed.keys.wrappers, ["una-phone"], [before]);

            const { kept } = yield* removing("una-again", una.browser, {
              sessions: [phone],
              rotation: Option.some(yield* withBasis(renewed.rotation, before.space, "una-again")),
            });

            if (Option.isNone(kept)) return yield* Effect.die("The removal kept no renewal");
            yield* KeyStoreTesting.restore;
            yield* sealedNotebook("una-again", una.keys, una.record);
            const confirmed = yield* KeyStoreTesting.signsIn("una-again", "confirmed");
            yield* sql`delete from auth_session where id = ${una.browser}`;
            yield* una.add(confirmed, yield* device("una-confirmed", 130, una.keys));
            const { resent } = yield* resending("una-again", confirmed, [kept.value]);

            const added = yield* KeyStore.addWrapper(
              "una-again",
              confirmed,
              yield* device("una-next", 130, renewed.next),
              Option.none(),
            ).pipe(
              Effect.as("added"),
              Effect.catchTags({ "Keys.Stale": () => Effect.succeed("turned away") }),
            );

            expect({
              resent: resent.outcomes,
              dropped: resent.dropped.includes("una-confirmed"),
              due: yield* KeyStore.renewalDue("una-again"),
              added,
            }).toEqual({ resent: ["applied"], dropped: true, due: true, added: "added" });
          }),
      );

      // Two renewals followed the notebook's first entry, and the restore goes back to before it.
      // The device that renewed holds epoch 2 and seals nothing below it.
      it.effect.each([
        // Nobody wrote since, so the boxes sent again open the epochs they are for.
        { account: "kim", fill: 60, meanwhile: "nothing", between: 0, epoch: 2, renewals: [] },
        // Another device opened epoch 0 with a new key, so no box fits, and each renewal opens one
        // more epoch until the notebook reaches the one the device holds.
        { account: "lou", fill: 65, meanwhile: "opened", between: 0, epoch: 0, renewals: [1, 2] },
        // As above, but the server is restored again after one or both of those renewals, which are sent
        // again too. The first opens epoch 1 and ended every session the due renewal names.
        {
          account: "nia",
          fill: 75,
          meanwhile: "opened, restored after a renewal",
          between: 1,
          epoch: 1,
          renewals: [2],
        },
        {
          account: "ole",
          fill: 80,
          meanwhile: "opened, restored after both",
          between: 2,
          epoch: 2,
          renewals: [],
        },
        // The second restore goes back to before the first entry again, and a device opens epoch 0 anew.
        {
          account: "mia",
          fill: 85,
          meanwhile: "opened, restored after a renewal, opened anew",
          between: 1,
          epoch: 0,
          renewals: [1, 2],
        },
        // The notebook went with its school.
        { account: "max", fill: 70, meanwhile: "gone", between: 0, epoch: undefined, renewals: [] },
      ])(
        "renewals sent again after a restore to before the first entry, meanwhile $meanwhile",
        ({ account, fill, meanwhile, between, epoch, renewals }) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const first = yield* keyed(account, fill);
            yield* KeyStoreTesting.backup;

            let current = { keys: first.keys, record: first.record };

            /** Renews from the epoch `notebook` is at, once the student reviewed the ways in. */
            const renewing = Effect.fnUntraced(function* (
              notebook: Effect.Success<ReturnType<typeof sealedNotebook>>,
            ) {
              const { wrappers } = (yield* WaysIn.list(account, Option.some(first.browser))).keys;
              const at = { ...notebook, epoch: (yield* keyEpoch(notebook.space)) ?? 0 };
              const next = yield* keeping(current, wrappers, [], [at]);
              const rotation = yield* withBasis(next.rotation, notebook.space, account);

              const { kept } = yield* removing(account, first.browser, {
                rotation: Option.some(rotation),
              });

              if (Option.isNone(kept)) return yield* Effect.die("The review kept no renewal");
              current = { keys: next.next, record: next.record };

              return kept.value;
            });

            const before = yield* sealedNotebook(account, first.keys, first.record);
            yield* KeyStore.removed(account, [`${account}-phone`]);
            const one = yield* renewing(before);
            yield* KeyStore.removed(account, [`${account}-tablet`]);
            const two = yield* renewing(before);
            const sent = [one, two];
            yield* KeyStoreTesting.restore;

            if (meanwhile === "nothing") {
              yield* sql`insert into space (id, kind, version) values (${before.space}, 'notebook', 1)`;
              yield* sql`
                insert into space_member (space_id, account_id, role)
                values (${before.space}, ${account}, 'owner')
              `;
            } else if (meanwhile !== "gone") {
              yield* sealedNotebook(account, first.keys, first.record);
            }

            if (between > 0) {
              const anew = meanwhile.endsWith("anew");

              if (!anew) yield* KeyStoreTesting.backup;
              yield* resending(account, first.browser, sent);

              for (let made = 0; made < between; made++) sent.push(yield* renewing(before));
              yield* KeyStoreTesting.restore;

              if (anew) yield* sealedNotebook(account, first.keys, first.record);
            }

            const { resent } = yield* resending(account, first.browser, sent);
            const reached = yield* keyEpoch(before.space);
            // Nobody renews until the renewals sent again are gone, as over the summer holidays.
            const kept = yield* keptFor(account, 36);
            const opened: Array<number | undefined> = [];

            while ((yield* KeyStore.renewalDue(account)) && opened.length < 5) {
              yield* renewing(before);
              opened.push(yield* keyEpoch(before.space));
            }

            yield* keptFor(account, 0);

            const awaited = yield* sql<{ readonly epochs: unknown }>`
              select awaited_epochs as epochs from key_resent where account_id = ${account}
            `;

            expect({
              outcomes: resent.outcomes,
              epoch: reached,
              kept,
              renewals: opened,
              awaited: awaited.map(({ epochs }) => epochs),
            }).toEqual({
              outcomes: sent.map(() => "applied"),
              epoch,
              kept: [],
              renewals,
              awaited: [{}],
            });
          }),
      );

      // The job deletes the first renewal 36 days after it, and a device still gets the second at 34.
      // A restore takes that one back, and once sent again it's kept for 35 days from then on.
      it.effect("a renewal goes 35 days after the server took it, or took it again", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* KeyStoreTesting.neverRestored;
          const ada = yield* keyed("ada", 90);
          const { wrappers } = (yield* WaysIn.list("ada", Option.some(ada.browser))).keys;
          const first = yield* keeping(ada, wrappers, []);
          yield* KeyStore.removed("ada");
          yield* KeyStore.rotateKept("ada", ada.browser, first.rotation);
          yield* KeyStoreTesting.backup;

          const second = yield* keeping(
            { keys: first.next, record: first.record },
            (yield* WaysIn.list("ada", Option.some(ada.browser))).keys.wrappers,
            [],
          );

          yield* KeyStore.removed("ada");
          yield* KeyStore.rotateKept("ada", ada.browser, second.rotation);
          yield* sql`
            update key_operation set created_at = now() - make_interval(days => 38 - 2 * generation)
            where account_id = 'ada'
          `;
          const kept = yield* keptFor("ada", 0);
          const served = Option.getOrThrow(yield* KeyStore.ownSeal("ada", ada.browser)).kept;

          yield* KeyStoreTesting.restore;
          const { resent } = yield* resending("ada", ada.browser, served);

          expect({
            kept,
            served: served.map((each) => each.rotation.record.generation),
            outcomes: resent.outcomes,
            at34: (yield* keptFor("ada", 34)).includes(2),
            at36: yield* keptFor("ada", 36),
          }).toEqual({ kept: [2], served: [2], outcomes: ["applied"], at34: true, at36: [] });
        }),
      );

      // In the 35 days after a restore, a renewal not sent again comes from the student's review of
      // the ways in (ADR 0046), which needs a fresh sign-in as every removal does.
      it.effect("after a restore, a removal of nothing renews only for a fresh sign-in", () =>
        Effect.gen(function* () {
          const jo = yield* keyed("jo", 50);
          const laptop = yield* signedIn("jo", 30);
          yield* jo.add(laptop, yield* device("jo-laptop", 51, jo.keys));
          yield* KeyStoreTesting.backup;
          yield* KeyStoreTesting.restore;

          const listed = (yield* WaysIn.list("jo", Option.some(jo.browser))).keys.wrappers;
          const renewed = yield* keeping(jo, listed, []);
          const rotation = Option.some(renewed.rotation);

          expect({
            quarantined: yield* KeyStore.quarantined,
            stale: yield* outcome(removing("jo", laptop, { rotation })),
            fresh: yield* outcome(removing("jo", jo.browser, { rotation })),
            generations: (yield* KeyStore.state("jo", Option.none())).records.map(
              (record) => record.generation,
            ),
          }).toEqual({
            quarantined: true,
            stale: "Keys.NotFresh",
            fresh: "removed",
            generations: [0, 1],
          });
        }),
      );
    });
  },
);

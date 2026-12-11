import { describe, expect, layer } from "@effect/vitest";
import { Keys } from "@stu/api/Keys";
import { AccountKey, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { Postgres18 } from "@stu/sync/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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
  secret,
  signedIn,
  withoutAddress,
} = KeyStoreTesting;

/** A passkey as Better Auth's registration stores it. */
const passkeyRow = (account: string, id: string, credentialId: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType",
        "backedUp", transports, "createdAt", aaguid)
      values (${id}, 'key', ${account}, ${credentialId}, 0, 'multiDevice', true, 'internal,hybrid',
        now(), 'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4')
    `,
  );

/** An account with its first generation published from `browser`, a session a moment old. */
const keyed = (account: string, fill: number, address = true) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    if (address) yield* SchoolTesting.account(account);
    else yield* withoutAddress(account);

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
    const found = yield* KeyStore.fetchSeals(account, Keys.Passkey.make({ credentialId }));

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

/** `WaysIn.remove` of nothing but what `removal` names. */
const removing = (account: string, session: string, removal: Partial<WaysIn.Removal>) =>
  WaysIn.remove(account, session, {
    sessions: removal.sessions ?? [],
    passkeys: removal.passkeys ?? [],
    card: removal.card ?? false,
    rotation: removal.rotation ?? Option.none(),
  });

describe.skipIf((Postgres18.socket ?? null) === null)("WaysIn on PostgreSQL 18", () => {
  layer(Layer.merge(SchoolTesting.database, TestCrypto.layer("WaysIn.test")))((it) => {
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
          // A new device opened the notebook with her own passkey and with the card once.
          yield* KeyStore.fetchSeals("lena", Keys.Passkey.make({ credentialId: "cred-own" }));
          yield* KeyStore.fetchSeals("lena", Keys.RecoveryCode.make({}));

          const listed = yield* WaysIn.list("lena", lena.browser);

          const renewed = yield* keeping(
            lena,
            listed.keys.wrappers,
            ["lena-phone", "lena-prf-thief", "lena-card"],
            [notebook],
          );

          const ended = yield* removing("lena", lena.browser, {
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
            seals: [
              { wrapper: "lena-device", generation: 1 },
              { wrapper: "lena-prf-own", generation: 1 },
            ],
            retired: 1,
            due: false,
            keyEpoch: 1,
            own: [true],
          });
        }),
    );

    // A passkey link's credential id is the device's word, so whoever holds the lost phone can add
    // one under Mia's own passkey. Only the links a device she keeps made stay; hers links again.
    it.effect(
      "drops every passkey link the removed device or an ended session made or whose passkey is gone, and keeps the passkey and the links a kept device made to it",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const mia = yield* keyed("mia", 20);
          const phone = yield* signedIn("mia", 1);
          const replaced = yield* signedIn("mia", 2);
          yield* passkeyRow("mia", "mia-pk", "cred");
          yield* mia.add(mia.browser, yield* passkey("mia-prf", "cred", 21, mia.keys));
          // "Kurz bestätigen" replaced the session that linked the passkey on another device.
          yield* mia.add(replaced, yield* passkey("mia-prf-replaced", "cred", 22, mia.keys));
          yield* sql`delete from auth_session where id = ${replaced}`;
          yield* mia.add(phone, yield* passkey("mia-prf-planted", "cred", 23, mia.keys));
          // Its passkey went, as confirming an address deletes them.
          yield* mia.add(mia.browser, yield* passkey("mia-prf-gone", "cred-gone", 24, mia.keys));
          const listed = yield* WaysIn.list("mia", mia.browser);

          const renewed = yield* keeping(mia, listed.keys.wrappers, [
            "mia-prf-replaced",
            "mia-prf-planted",
            "mia-prf-gone",
          ]);

          yield* removing("mia", mia.browser, {
            sessions: [phone],
            rotation: Option.some(renewed.rotation),
          });

          expect({
            listed: listed.keys.wrappers.map(({ statement }) => statement.id),
            wrappers: yield* wrapperIds("mia"),
            passkeys: yield* passkeyIds("mia"),
            opens: yield* opens("mia", "cred", 21, renewed.record),
          }).toEqual({
            listed: [
              "mia-device",
              "mia-prf",
              "mia-prf-replaced",
              "mia-prf-planted",
              "mia-prf-gone",
            ],
            wrappers: ["mia-device", "mia-prf"],
            passkeys: ["mia-pk"],
            opens: [true],
          });
        }),
    );

    // ADR 0043: a sign-in without the key, which may be a thief's, removes devices only.
    it.effect(
      "refuses a removal of a passkey or the card without a renewal, of the asking device or of nothing, and changes nothing",
      () =>
        Effect.gen(function* () {
          const noa = yield* keyed("noa", 30, false);
          const card = yield* cardFrom("noa-card", 31, noa.keys);
          yield* noa.add(noa.browser, card, Option.some(loginOf(31)));
          const phone = yield* signedIn("noa", 1);
          yield* passkeyRow("noa", "noa-pk", "cred");
          const renewed = yield* keeping(noa, (yield* KeyStore.state("noa")).wrappers, []);

          const attempt = (removal: Partial<WaysIn.Removal>) =>
            outcome(removing("noa", noa.browser, removal));

          expect({
            passkey: yield* attempt({ sessions: [phone], passkeys: ["noa-pk"] }),
            card: yield* attempt({ card: true }),
            own: yield* attempt({ sessions: [noa.browser] }),
            nothing: yield* attempt({ rotation: Option.some(renewed.rotation) }),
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
          const before = yield* KeyStore.state("ivo");
          const renewed = yield* keeping(ivo, before.wrappers, ["ivo-card"]);

          yield* removing("ivo", ivo.browser, {
            card: true,
            rotation: Option.some(renewed.rotation),
          });

          const after = yield* KeyStore.state("ivo");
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
            card: (yield* WaysIn.list("ivo", ivo.browser)).card,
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
          const renewed = yield* keeping(ida, (yield* KeyStore.state("ida")).wrappers, []);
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
          const { wrappers } = (yield* WaysIn.list("ole", ole.browser)).keys;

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
            named: yield* attempt(["ole-phone"]),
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
          const renewed = yield* keeping(uta, (yield* KeyStore.state("uta")).wrappers, []);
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
            demo: yield* outcome(removing("demo-uta", demo, { sessions: [tester] })),
          };

          const ended = yield* removing("uta", uta.browser, { sessions: [phone, old] });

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
              demo: "Devices.DemoAccount",
            },
            ended: [phone, old].toSorted(),
            sessions: [uta.browser],
            due: true,
            ben: [[ben], ["pk-ben"]],
          });
        }),
    );
  });
});

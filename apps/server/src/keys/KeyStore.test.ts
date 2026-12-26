import { describe, expect, layer } from "@effect/vitest";
import { Keys } from "@stu/api/Keys";
import { AccountKey, SpaceKey, Wrapper } from "@stu/e2ee";
import { EmptyPrfWrapper, TestCrypto } from "@stu/e2ee/testing";
import { Postgres18 } from "@stu/sync/testing";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Pool } from "pg";
import { AccountLock } from "../account/AccountLock.ts";
import { Containment } from "../account/Containment.ts";
import { Deletion } from "../account/Deletion.ts";
import { CardLogins } from "../auth/CardLogins.ts";
import { FreshSignIn } from "../auth/FreshSignIn.ts";
import { Sessions } from "../auth/Sessions.ts";
import { SignedInDevices } from "../account/SignedInDevices.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { KeyStore } from "./KeyStore.ts";
import { KeyStoreTesting } from "./KeyStoreTesting.ts";

const {
  cardFrom,
  device,
  firstDevice,
  loginOf,
  passkey,
  passkeyRow,
  renewal,
  sealedNotebook,
  secret,
  signedIn,
  withoutAddress,
} = KeyStoreTesting;

const recordJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(AccountKey.Record)),
);

const decodeBox = Schema.decodeUnknownEffect(Schema.toCodecJson(SpaceKey.KeyBox));

/** `rotation` with other staged cards sealed to, or with none sent, as the release before does. */
const withStaged = (
  { record, wrappers, boxes }: Keys.Rotation,
  staged?: ReadonlyArray<Keys.Sealed>,
) =>
  staged === undefined
    ? Keys.Rotation.make({ record, wrappers, boxes })
    : Keys.Rotation.make({ record, wrappers, boxes, staged });

const card = (account: string, keys: AccountKey.Keys) =>
  Effect.map(
    Wrapper.create(
      { id: `${account}-card`, kind: "code", place: "card", credentialId: "" },
      secret(3, 16),
      keys,
    ),
    (created) => Keys.Sealed.make(created),
  );

/**
 * Stops the next `armed` asks for random bytes, each telling `held` and waiting for one `release`.
 * A card replacement asks after its locks, for its new login's row id.
 */
class Pause extends Context.Service<
  Pause,
  {
    readonly armed: Ref.Ref<number>;
    readonly held: Queue.Queue<void>;
    readonly release: Queue.Queue<void>;
  }
>()("@stu/server/keys/KeyStore.test/Pause") {}

/** `SchoolTesting.database` with a `Crypto` that `Pause` stops. */
const pausing = Layer.effect(Crypto.Crypto)(
  Effect.gen(function* () {
    const crypto = yield* Crypto.Crypto;
    const pause = yield* Pause;

    return {
      ...crypto,
      randomBytes: (size: number) =>
        Ref.modify(pause.armed, (left) => [left > 0, Math.max(0, left - 1)] as const).pipe(
          Effect.flatMap((stops) =>
            stops
              ? Effect.andThen(Queue.offer(pause.held, undefined), Queue.take(pause.release))
              : Effect.void,
          ),
          Effect.andThen(crypto.randomBytes(size)),
        ),
    };
  }),
).pipe(
  Layer.provideMerge(
    Layer.effect(Pause)(
      Effect.all(
        {
          armed: Ref.make(0),
          held: Queue.unbounded<void>(),
          release: Queue.unbounded<void>(),
        },
        { concurrency: 1 },
      ),
    ),
  ),
  Layer.provideMerge(SchoolTesting.database),
);

/**
 * An account without an address, signed in a moment ago, with its keys and a first card whose
 * login `fill` makes, and `replace`, which adds a new card with a new login, as a device does.
 */
const cardAccount = (account: string, fill: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* withoutAddress(account);
    const first = yield* firstDevice(account, fill);
    const session = yield* signedIn(account, 0);
    const device = Option.some({ wrapper: first.device, session });
    yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, device));
    const card = yield* cardFrom(`${account}-card-1`, fill + 1, first.keys);
    yield* KeyStore.addWrapper(account, session, card, Option.some(loginOf(fill + 1)));

    return {
      replace: (id: string, cardFill: number, login: string) =>
        Effect.flatMap(cardFrom(id, cardFill, first.keys), (wrapper) =>
          KeyStore.addWrapper(account, session, wrapper, Option.some(login)),
        ),
    };
  });

const fetches = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly count: number }>`
      select count(*)::int as count from recovery_event
      where account_id = ${account} and at > now() - interval '24 hours'
    `,
  ).pipe(Effect.map(([row]) => row?.count));

/** The SHA-256 of a session's token, as a renewal due keeps it. */
const tokenHash = (token: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((bytes) => Hex.encode(new Uint8Array(bytes))),
  );

const isInvalid = Schema.is(Keys.Invalid);

/** A refusal's `Keys.Invalid` reason, or its tag. */
const reason = (error: { readonly _tag: string }) => (isInvalid(error) ? error.reason : error._tag);

/** An account with its first generation published from a session a moment old. */
const started = Effect.fnUntraced(function* (account: string, fill: number, address: boolean) {
  const sql = yield* SqlClient.SqlClient;
  yield* address ? SchoolTesting.account(account) : withoutAddress(account);
  const first = yield* firstDevice(account, fill);
  const session = yield* signedIn(account, 0);

  yield* sql.withTransaction(
    KeyStore.publishFirst(account, first.record, Option.some({ wrapper: first.device, session })),
  );

  /** "Notfallkarte erstellen" on `from`, by an app that confirms the card later. */
  const make = (from: string, card: number, options: KeyStore.NewCard = { confirms: true }) =>
    Effect.flatMap(cardFrom(`${account}-card-${card}`, card, first.keys), (wrapper) =>
      KeyStore.newCard(account, from, wrapper, loginOf(card), options),
    );

  const confirm = (from: string, card: number) =>
    KeyStore.confirmCard(account, from, loginOf(card)).pipe(
      Effect.as("confirmed"),
      Effect.catch((error) => Effect.succeed(reason(error))),
    );

  return { ...first, session, make, confirm };
});

describe.skipIf((Postgres18.socket ?? null) === null)("KeyStore on PostgreSQL 18", () => {
  layer(
    Layer.mergeAll(
      SchoolTesting.database,
      TestCrypto.layer("KeyStore.test"),
      KeyStoreTesting.receipts,
    ),
  )((it) => {
    it.effect(
      "publishes generation 0 once: the same record again changes nothing, another one is refused, and of two at once one wins",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("lena");
          const lena = yield* firstDevice("lena", 10);
          const other = yield* firstDevice("lena", 20);

          const lenaSession = yield* signedIn("lena", 0);
          const publish = Option.some({ wrapper: lena.device, session: lenaSession });

          yield* sql.withTransaction(KeyStore.publishFirst("lena", lena.record, publish));
          yield* sql.withTransaction(KeyStore.publishFirst("lena", lena.record, publish));

          const refused = yield* Effect.flip(
            sql.withTransaction(KeyStore.publishFirst("lena", other.record, Option.none())),
          );

          yield* SchoolTesting.account("tom");
          const tomSession = yield* signedIn("tom", 0);

          const race = yield* Effect.forEach(
            [yield* firstDevice("tom", 30), yield* firstDevice("tom", 40)],
            (tom) =>
              sql
                .withTransaction(
                  KeyStore.publishFirst(
                    "tom",
                    tom.record,
                    Option.some({ wrapper: tom.device, session: tomSession }),
                  ),
                )
                .pipe(
                  Effect.as("published"),
                  Effect.catchTags({ "Keys.ChainExists": (error) => Effect.succeed(error._tag) }),
                ),
            { concurrency: "unbounded" },
          );

          const state = yield* KeyStore.state("lena", Option.some(lenaSession));

          expect({
            records: state.records.length,
            wrappers: state.wrappers.map((wrapper) => wrapper.statement.id),
            matches: AccountKey.matches(lena.keys, state.records[0] ?? other.record),
            refused: refused._tag,
            race: race.toSorted(),
            tom: (yield* KeyStore.state("tom", Option.some(tomSession))).wrappers.length,
          }).toEqual({
            records: 1,
            wrappers: ["lena-device"],
            matches: true,
            refused: "Keys.ChainExists",
            race: ["Keys.ChainExists", "published"],
            tom: 1,
          });
        }),
    );

    // Device 1 sends card A and loses the answer. Device 2 replaces A with B. Device 1 then sends A
    // again, still fresh: that must not make the retired card the account's card again.
    it.effect("a card a newer card retired stays retired when a device resends it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const ids = (account: string, session: string) =>
          Effect.map(KeyStore.state(account, Option.some(session)), (state) =>
            state.wrappers.map((wrapper) => wrapper.statement.id),
          );

        const replay = (account: string, address: boolean, fill: number) =>
          Effect.gen(function* () {
            if (address) yield* SchoolTesting.account(account);
            else yield* withoutAddress(account);

            const first = yield* firstDevice(account, fill);
            const one = yield* signedIn(account, 1);
            const two = yield* signedIn(account, 2);
            yield* sql.withTransaction(
              KeyStore.publishFirst(
                account,
                first.record,
                Option.some({ wrapper: first.device, session: one }),
              ),
            );

            const card = (id: string, cardFill: number, keys = first.keys) =>
              cardFrom(`${account}-card-${id}`, cardFill, keys);

            const loginA = Option.some(loginOf(fill + 1));
            const loginB = Option.some(loginOf(fill + 2));

            yield* KeyStore.addWrapper(account, one, yield* card("a", fill + 1), loginA);
            yield* KeyStore.addWrapper(account, two, yield* card("b", fill + 2), loginB);

            // Device 2 renews the key at once, as B's retirement of A made that due.
            const { wrappers } = yield* KeyStore.state(account, Option.some(two));
            const renewed = yield* renewal(first.keys, first.record, wrappers, []);
            yield* KeyStore.rotate(account, two, renewed.rotation);

            // B signed out device 1 of an account without an address; it signs in again, as with
            // its passkey, and still holds A.
            const again = yield* KeyStoreTesting.signsIn(account, "again");

            const replayed = yield* Effect.flip(
              KeyStore.addWrapper(account, again, yield* card("a", fill + 1, renewed.next), loginA),
            );

            // Device 2 resends its own card after a lost answer: nothing changes.
            yield* KeyStore.addWrapper(
              account,
              two,
              yield* card("b", fill + 2, renewed.next),
              loginB,
            );
            const afterReplay = yield* ids(account, two);

            const logins = [
              yield* CardLogins.owner(loginOf(fill + 1)),
              yield* CardLogins.owner(loginOf(fill + 2)),
            ];

            // A genuinely new card still replaces B.
            yield* KeyStore.addWrapper(
              account,
              two,
              yield* card("c", fill + 3, renewed.next),
              Option.some(loginOf(fill + 3)),
            );

            return {
              replayed: replayed._tag === "Keys.Invalid" ? replayed.reason : replayed._tag,
              afterReplay,
              logins: address ? [] : logins,
              afterNew: yield* ids(account, two),
            };
          });

        expect({
          email: yield* replay("rufus", true, 140),
          withoutAddress: yield* replay("wanda", false, 150),
        }).toEqual({
          email: {
            replayed: "statement",
            afterReplay: ["rufus-device", "rufus-card-b"],
            logins: [],
            afterNew: ["rufus-device", "rufus-card-c"],
          },
          // B's login replaced A's and ended device 1's session, so its wrapper no longer counts.
          withoutAddress: {
            replayed: "statement",
            afterReplay: ["wanda-card-b"],
            logins: [Option.none(), Option.some("wanda")],
            afterNew: ["wanda-card-c"],
          },
        });
      }),
    );

    // ADR 0043: a thief who holds the old root key can't add a way in the renewal seals to.
    it.effect(
      "takes a passkey or Notfallkarte only from a sign-in in the last ten minutes and while no renewal is due, a device wrapper from any sign-in, and while one is due from a later one",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("mia");
          const mia = yield* firstDevice("mia", 50);
          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "mia",
              mia.record,
              Option.some({ wrapper: mia.device, session: yield* signedIn("mia", 0) }),
            ),
          );
          const notfallkarte = yield* card("mia", mia.keys);
          const old = yield* signedIn("mia", 11);
          const fresh = yield* signedIn("mia", 9);

          const laptop = yield* device("mia-laptop", 51, mia.keys);

          const refused = yield* Effect.flip(
            KeyStore.addWrapper("mia", old, notfallkarte, Option.none()),
          );

          yield* KeyStore.addWrapper("mia", old, laptop, Option.none());
          yield* KeyStore.addWrapper("mia", fresh, notfallkarte, Option.none());

          yield* KeyStore.removed("mia");
          const phone = yield* signedIn("mia", 2);

          const due = {
            passkey: reason(
              yield* Effect.flip(
                KeyStore.addWrapper(
                  "mia",
                  phone,
                  yield* passkey("mia-prf", "cred", 52, mia.keys),
                  Option.none(),
                ),
              ),
            ),
            newCard: reason(
              yield* Effect.flip(
                KeyStore.newCard(
                  "mia",
                  phone,
                  yield* cardFrom("mia-card-2", 53, mia.keys),
                  loginOf(53),
                ),
              ),
            ),
            earlierDevice: reason(
              yield* Effect.flip(
                KeyStore.addWrapper(
                  "mia",
                  phone,
                  yield* device("mia-phone", 54, mia.keys),
                  Option.none(),
                ),
              ),
            ),
          };

          // The session whose own step it was adds its device, as after changing the password.
          const step = yield* signedIn("mia", 3);
          yield* KeyStore.removed("mia", [], step);
          yield* KeyStore.addWrapper(
            "mia",
            step,
            yield* device("mia-step", 56, mia.keys),
            Option.none(),
          );
          const later = yield* KeyStoreTesting.signsIn("mia", "later");

          yield* KeyStore.addWrapper(
            "mia",
            later,
            yield* device("mia-new-phone", 55, mia.keys),
            Option.none(),
          );

          expect({
            refused: refused._tag,
            due,
            wrappers: (yield* KeyStore.state("mia", Option.some(phone))).wrappers.map(
              (wrapper) => wrapper.statement.id,
            ),
          }).toEqual({
            refused: "Keys.NotFresh",
            due: { passkey: "Keys.Stale", newCard: "Keys.Stale", earlierDevice: "Keys.Stale" },
            wrappers: ["mia-device", "mia-laptop", "mia-card", "mia-step", "mia-new-phone"],
          });
        }),
    );

    it.effect(
      "refuses the 21st seal fetch in 24 hours since a sign-in, records exactly the fetches that found a seal, and the sweep deletes only those older than 12 months",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("ben");
          const ben = yield* firstDevice("ben", 60);
          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "ben",
              ben.record,
              Option.some({ wrapper: ben.device, session: yield* signedIn("ben", 0) }),
            ),
          );
          yield* KeyStore.addWrapper("ben", "ben-0", yield* card("ben", ben.keys), Option.none());

          // A fetch from yesterday no longer counts.
          yield* sql`
            insert into recovery_event (account_id, kind, method, at)
            values ('ben', 'sealsFetched', 'code', now() - interval '25 hours')
          `;

          // One second inside and outside 12 months before the sweep's time.
          yield* sql`
            insert into recovery_event (account_id, kind, method, credential_id, at)
            values ('ben', 'sealsFetched', 'prf', 'inside', '2025-11-27T12:00:01Z'),
              ('ben', 'sealsFetched', 'prf', 'outside', '2025-11-27T11:59:59Z')
          `;

          const byCode = Keys.RecoveryCode.make({});
          const byPasskey = Keys.Passkey.make({ credentialId: "x" });
          const laptop = yield* signedIn("ben", 26 * 60);
          const passkey = yield* KeyStore.fetchSeals("ben", laptop, byPasskey);
          const afterPasskey = yield* fetches("ben");
          const found = yield* KeyStore.fetchSeals("ben", laptop, byCode);
          const [sealed] = found.wrappers;

          if (sealed === undefined) return yield* Effect.die("The card's seal wasn't fetched");

          const recovered = yield* Wrapper.recover(
            "code",
            secret(3, 16),
            "ben",
            sealed.statement,
            sealed.seal,
            found.records,
          );

          yield* Effect.repeat(KeyStore.fetchSeals("ben", laptop, byCode), { times: 18 });
          yield* KeyStore.sweepFetches(DateTime.makeUnsafe("2026-11-27T12:00:00Z"));
          const refused = yield* Effect.flip(KeyStore.fetchSeals("ben", laptop, byCode));

          // What the laptop fetched keeps no device out that signs in now.
          const newDevice = yield* KeyStoreTesting.fetchSeals("ben", byCode);
          yield* sql`delete from auth_session where id = ${laptop}`;
          const signedOut = yield* Effect.flip(KeyStore.fetchSeals("ben", laptop, byCode));

          const old = yield* sql<{ readonly credential_id: string }>`
            select credential_id from recovery_event
            where account_id = 'ben' and credential_id is not null
          `;

          expect({
            passkey: passkey.wrappers.length,
            afterPasskey,
            recovered: AccountKey.matches(recovered, ben.record),
            refused: refused._tag,
            newDevice: newDevice.wrappers.length,
            signedOut: signedOut._tag,
            fetches: yield* fetches("ben"),
            old: old.map((row) => row.credential_id),
          }).toEqual({
            passkey: 0,
            afterPasskey: 0,
            recovered: true,
            refused: "Keys.TooManyAttempts",
            newDevice: 1,
            signedOut: "Keys.SignedOut",
            fetches: 21,
            old: ["inside"],
          });
        }),
    );
    it.effect(
      "signs in with the card of an account without an address, and a new card retires the old one's login, and for every account its wrappers",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* withoutAddress("noa");
          const noa = yield* firstDevice("noa", 100);
          const session = yield* signedIn("noa", 0);
          // The device of someone who found the first card and signed in with it.
          const finder = yield* signedIn("noa", 30);
          const first = Option.some({ wrapper: noa.device, session });
          yield* sql.withTransaction(KeyStore.publishFirst("noa", noa.record, first));

          const add = (wrapper: Keys.Sealed, login: Option.Option<string>) =>
            KeyStore.addWrapper("noa", session, wrapper, login);

          const owner = (fill: number) => CardLogins.owner(loginOf(fill));

          const card1 = yield* cardFrom("noa-card-1", 101, noa.keys);
          // The app one release back sends no login: such a card couldn't sign in.
          const withoutLogin = yield* Effect.flip(add(card1, Option.none()));
          yield* add(card1, Option.some(loginOf(1)));
          // The same card in the password manager is the same card.
          yield* add(
            yield* cardFrom("noa-card-1-saved", 101, noa.keys, "passwordManager"),
            Option.some(loginOf(1)),
          );

          const sessions = Effect.map(
            sql<{
              readonly id: string;
            }>`select id from auth_session where "userId" = 'noa' order by id`,
            (rows) => rows.map(({ id }) => id),
          );

          const firstCard = {
            owner: yield* owner(1),
            wrappers: (yield* KeyStore.state("noa", Option.some(session))).wrappers.length,
            sessions: yield* sessions,
          };

          // A new card signs out the finder of the old one, as a new password would.
          const ended = yield* add(
            yield* cardFrom("noa-card-2", 102, noa.keys),
            Option.some(loginOf(2)),
          );

          // Another account can't take Noa's card, nor an email account's card sign in.
          yield* withoutAddress("eli");
          const eli = yield* firstDevice("eli", 110);
          const eliSession = yield* signedIn("eli", 0);
          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "eli",
              eli.record,
              Option.some({ wrapper: eli.device, session: eliSession }),
            ),
          );

          const taken = yield* Effect.flip(
            KeyStore.addWrapper(
              "eli",
              eliSession,
              yield* cardFrom("eli-card", 111, eli.keys),
              Option.some(loginOf(2)),
            ),
          );

          yield* SchoolTesting.account("max");
          const max = yield* firstDevice("max", 120);
          const maxSession = yield* signedIn("max", 0);
          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "max",
              max.record,
              Option.some({ wrapper: max.device, session: maxSession }),
            ),
          );
          yield* KeyStore.addWrapper(
            "max",
            maxSession,
            yield* card("max", max.keys),
            Option.some(loginOf(3)),
          );

          // An email account's card opens the notebook only, and a new one retires it too.
          yield* KeyStore.addWrapper(
            "max",
            maxSession,
            yield* cardFrom("max-card-2", 121, max.keys),
            Option.some(loginOf(4)),
          );

          expect({
            withoutLogin:
              withoutLogin._tag === "Keys.Invalid" ? withoutLogin.reason : withoutLogin._tag,
            firstCard,
            card1: yield* owner(1),
            card2: yield* owner(2),
            wrappers: (yield* KeyStore.state("noa", Option.some(session))).wrappers.map(
              (wrapper) => wrapper.statement.id,
            ),
            seals: (yield* sql`select 1 from key_wrapper_seal where account_id = 'noa'`).length,
            taken: taken._tag === "Keys.Invalid" ? taken.reason : taken._tag,
            email: yield* owner(3),
            emailWrappers: (yield* KeyStore.state("max", Option.some(maxSession))).wrappers.map(
              (wrapper) => wrapper.statement.id,
            ),
            ended,
            sessions: yield* sessions,
          }).toEqual({
            withoutLogin: "statement",
            firstCard: {
              owner: Option.some("noa"),
              wrappers: 3,
              sessions: [session, finder].toSorted(),
            },
            card1: Option.none(),
            card2: Option.some("noa"),
            wrappers: ["noa-device", "noa-card-2"],
            seals: 2,
            taken: "statement",
            email: Option.none(),
            emailWrappers: ["max-device", "max-card-2"],
            ended: [finder],
            sessions: [session],
          });
        }),
    );
    // QA P7: a card-only account's new card retired the old one before the student had typed it
    // back once, so a code never written down lost the account.
    // ADR 0050: the account signed up with its card, so the card goes on signing in beside the
    // address, and a new card has to retire the old one's login.
    it.effect(
      "a new card of an account that added an address is staged, or at once from an older app, and retires the old card's login",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* withoutAddress("rosa");
          const rosa = yield* firstDevice("rosa", 220);
          const session = yield* signedIn("rosa", 0);
          const first = Option.some({ wrapper: rosa.device, session });
          yield* sql.withTransaction(KeyStore.publishFirst("rosa", rosa.record, first));

          const add = (fill: number) =>
            Effect.flatMap(cardFrom(`rosa-card-${fill}`, fill, rosa.keys), (wrapper) =>
              KeyStore.addWrapper("rosa", session, wrapper, Option.some(loginOf(fill))),
            );

          const signsIn = Effect.forEach(
            [224, 225, 226],
            (fill) => Effect.map(CardLogins.owner(loginOf(fill)), Option.isSome),
            { concurrency: 1 },
          );

          yield* add(224);
          yield* sql`
            update auth_user set email = 'rosa@example.test', "emailVerified" = true where id = 'rosa'
          `;
          yield* add(225);
          const older = yield* signsIn;

          // The device renewed the key after the old card went.
          yield* sql`delete from key_renewal where account_id = 'rosa'`;

          const waiting = yield* KeyStore.newCard(
            "rosa",
            session,
            yield* cardFrom("rosa-card-226", 226, rosa.keys),
            loginOf(226),
            { confirms: true },
          );

          const before = yield* signsIn;
          yield* KeyStore.confirmCard("rosa", session, loginOf(226));

          expect({ older, waiting, before, after: yield* signsIn }).toEqual({
            older: [false, true, false],
            waiting: "staged",
            before: [false, true, false],
            after: [false, false, true],
          });
        }),
    );

    it.effect(
      "a new card of an account without an address changes nothing until its read-back confirms it, and an email account's counts at once",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* withoutAddress("pia");
          const pia = yield* firstDevice("pia", 200);
          const session = yield* signedIn("pia", 0);
          const laptop = yield* signedIn("pia", 30);
          const first = Option.some({ wrapper: pia.device, session });
          yield* sql.withTransaction(KeyStore.publishFirst("pia", pia.record, first));
          yield* KeyStore.addWrapper(
            "pia",
            session,
            yield* cardFrom("pia-card-1", 201, pia.keys),
            Option.some(loginOf(201)),
          );

          const card2 = yield* cardFrom("pia-card-2", 202, pia.keys);
          const card3 = yield* cardFrom("pia-card-3", 203, pia.keys);

          const now = Effect.gen(function* () {
            const seals = yield* KeyStoreTesting.fetchSeals("pia", Keys.RecoveryCode.make({}));

            return {
              signsIn: [
                Option.isSome(yield* CardLogins.owner(loginOf(201))),
                Option.isSome(yield* CardLogins.owner(loginOf(203))),
              ],
              opens: seals.wrappers.map((wrapper) => wrapper.statement.id),
              sessions: (yield* sql<{ readonly id: string }>`
                select id from auth_session where "userId" = 'pia' order by id
              `).map(({ id }) => id),
              due: yield* KeyStore.renewalDue("pia"),
            };
          });

          const stale = yield* Effect.flip(KeyStore.newCard("pia", laptop, card2, loginOf(202)));

          const staged = yield* KeyStore.newCard("pia", session, card2, loginOf(202));
          // The student went back and made another one: it takes the first one's place.
          yield* KeyStore.newCard("pia", session, card3, loginOf(203));
          const waiting = yield* now;

          const replaced = yield* Effect.flip(KeyStore.confirmCard("pia", session, loginOf(202)));

          const elsewhere = yield* Effect.flip(KeyStore.confirmCard("pia", laptop, loginOf(203)));

          // Writing the code down took longer than a fresh sign-in lasts.
          yield* sql`update auth_session set "createdAt" = now() - interval '1 hour' where id = ${session}`;
          const [approved] = yield* sql<{ readonly seal: unknown }>`select seal from pending_card`;
          const ended = yield* KeyStore.confirmCard("pia", session, loginOf(203));

          const [kept] = yield* sql<{ readonly seal: unknown }>`
            select seal from key_wrapper_seal where account_id = 'pia' and wrapper_id = 'pia-card-3'
          `;

          const confirmed = yield* now;
          // The answer was lost, and the device sends it again.
          const again = yield* KeyStore.confirmCard("pia", session, loginOf(203));

          yield* SchoolTesting.account("juno");
          const juno = yield* firstDevice("juno", 210);
          const junoSession = yield* signedIn("juno", 0);
          yield* signedIn("juno", 30);
          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "juno",
              juno.record,
              Option.some({ wrapper: juno.device, session: junoSession }),
            ),
          );
          yield* KeyStore.addWrapper(
            "juno",
            junoSession,
            yield* cardFrom("juno-card-1", 211, juno.keys),
            Option.some(loginOf(211)),
          );

          const firstDue = yield* KeyStore.renewalDue("juno");

          const email = yield* KeyStore.newCard(
            "juno",
            junoSession,
            yield* cardFrom("juno-card-2", 212, juno.keys),
            loginOf(212),
          );

          expect({
            stale: reason(stale),
            staged,
            waiting,
            replaced: reason(replaced),
            elsewhere: reason(elsewhere),
            ended,
            confirmed,
            again,
            left: (yield* sql`select 1 from pending_card`).length,
            approvedSeal: kept?.seal,
            email,
            emailWrappers: (yield* KeyStore.state("juno", Option.some(junoSession))).wrappers.map(
              (wrapper) => wrapper.statement.id,
            ),
            emailSessions: (yield* sql`select 1 from auth_session where "userId" = 'juno'`).length,
            emailDue: [firstDue, yield* KeyStore.renewalDue("juno")],
          }).toEqual({
            stale: "Keys.NotFresh",
            staged: "staged",
            waiting: {
              signsIn: [true, false],
              opens: ["pia-card-1"],
              sessions: [laptop, session].toSorted(),
              due: false,
            },
            replaced: "unstaged",
            elsewhere: "unstaged",
            ended: [laptop],
            // Whoever held the old card or the laptop's session may hold the root key.
            confirmed: {
              signsIn: [false, true],
              opens: ["pia-card-3"],
              sessions: [session],
              due: true,
            },
            again: [],
            left: 0,
            approvedSeal: approved?.seal ?? "missing",
            email: "added",
            emailWrappers: ["juno-device", "juno-card-2"],
            emailSessions: 2,
            emailDue: [false, true],
          });
        }),
    );
    // S2 and S6 (every-way-to-lose-the-notebook.md): a new card retired the old one, and counted on
    // the student's other devices, before the student had its code.
    it.effect.each([
      {
        app: "this release",
        account: "wolf",
        fill: 20,
        options: { confirms: true },
        made: { cards: ["counts", "opens"], dead: 0, due: false },
      },
      {
        app: "the release before",
        account: "willi",
        fill: 25,
        options: {},
        made: { cards: ["gone", "counts"], dead: 0, due: true },
      },
    ])(
      "an email account's new card opens the notebook at once, and counts and retires the old one once confirmed, or at once from $app",
      ({ account, fill, options, made }) =>
        Effect.gen(function* () {
          const student = yield* started(account, fill, true);
          const [old, next] = [fill + 2, fill + 3];
          const oldCard = yield* cardFrom(`${account}-card-${old}`, old, student.keys);
          yield* KeyStore.addWrapper(account, student.session, oldCard, Option.none());

          const now = Effect.gen(function* () {
            return {
              ...(yield* KeyStoreTesting.cardsOf(account, [old, next])),
              due: yield* KeyStore.renewalDue(account),
            };
          });

          const answer = yield* student.make(student.session, next, options);
          const afterMaking = yield* now;
          // The answer was lost, and the device sends the same card again.
          const resent = afterMaking.due ? "added" : yield* student.make(student.session, next);

          if (options.confirms === true) yield* student.confirm(student.session, next);

          expect({
            answer,
            afterMaking,
            resent,
            after: yield* now,
            // D60: an email account's card signs in nowhere.
            signsIn: yield* CardLogins.signsIn(account),
          }).toEqual({
            answer: "added",
            afterMaking: made,
            resent: "added",
            after: { cards: ["gone", "counts"], dead: 0, due: true },
            signsIn: false,
          });
        }),
    );

    // S5: two devices show a new card each. Whichever the student confirms first is the card, and
    // the other device hears that its own is gone. Never a card that counts and opens nothing.
    it.effect.each([
      { account: "arne", fill: 40, address: true, order: "B, then A" },
      { account: "asta", fill: 45, address: true, order: "A, then B" },
      { account: "ayla", fill: 50, address: true, order: "both at once" },
      { account: "bela", fill: 55, address: false, order: "B, then A" },
      { account: "bine", fill: 60, address: false, order: "A, then B" },
      { account: "bodo", fill: 65, address: false, order: "both at once" },
    ])(
      "of two new cards the first confirmed stays, with an address: $address, confirmed $order",
      ({ account, fill, address, order }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const student = yield* started(account, fill, address);
          const laptop = yield* signedIn(account, 1);
          const [a, b] = [fill + 2, fill + 3];
          const made = [yield* student.make(student.session, a), yield* student.make(laptop, b)];
          const before = yield* KeyStoreTesting.cardsOf(account, [a, b]);
          // That look opened the notebook with both, which nobody did here.
          yield* sql`update auth_account set used = null where "userId" = ${account}`;

          const confirmA = student.confirm(student.session, a);
          const confirmB = student.confirm(laptop, b);

          const said =
            order === "A, then B"
              ? yield* Effect.all({ a: confirmA, b: confirmB }, { concurrency: 1 })
              : yield* Effect.all(
                  { b: confirmB, a: confirmA },
                  { concurrency: order === "both at once" ? 2 : 1 },
                );

          const aWins = said.a === "confirmed";
          const { cards, dead } = yield* KeyStoreTesting.cardsOf(account, [a, b]);

          const signsIn = yield* Effect.forEach(
            [a, b],
            (card) => Effect.map(CardLogins.owner(loginOf(card)), Option.isSome),
            { concurrency: 1 },
          );

          expect({
            made,
            before: before.cards,
            said: Arr.sort([said.a, said.b], Order.String),
            first: order === "both at once" || aWins === (order === "A, then B"),
            cards,
            dead,
            signsIn,
            sessions: (yield* KeyStoreTesting.sessions(account)).length,
          }).toEqual({
            made: ["added", "added"],
            before: ["opens", "opens"],
            said: ["confirmed", "unstaged"],
            first: true,
            cards: aWins ? ["counts", "gone"] : ["gone", "counts"],
            dead: 0,
            signsIn: address ? [false, false] : [aWins, !aWins],
            // Nobody signed in with either card, so none of the student's devices is signed out.
            sessions: 2,
          });
        }),
    );

    // An account without an address, whose first card signs in before the student says that they have
    // it. Whoever photographed it uses a client that never confirms it, as only the app does.
    it.effect.each([
      { account: "ilse", fill: 85, used: "by nobody", ended: false },
      { account: "imke", fill: 90, used: "to sign in", ended: true },
      { account: "inga", fill: 95, used: "to open the notebook", ended: true },
    ])(
      "a second card after a first one used $used signs the other devices out: $ended",
      ({ account, fill, used, ended }) =>
        Effect.gen(function* () {
          const student = yield* started(account, fill, false);
          const [first, second] = [fill + 2, fill + 3];
          yield* student.make(student.session, first);

          const other =
            used === "to sign in"
              ? Option.getOrThrow(
                  yield* CardLogins.signInWith(loginOf(first), () => signedIn(account, 1)),
                )
              : yield* signedIn(account, 1);

          if (used === "to open the notebook") {
            yield* KeyStore.fetchSeals(account, other, Keys.RecoveryCode.make({}));
          }

          yield* KeyStore.addWrapper(
            account,
            other,
            yield* KeyStoreTesting.device(`${account}-other`, fill + 4, student.keys),
            Option.none(),
          );
          yield* student.make(student.session, second);
          const said = yield* student.confirm(student.session, second);
          const { wrappers } = yield* KeyStore.state(account, Option.some(student.session));

          expect({
            said,
            sessions: yield* KeyStoreTesting.sessions(account),
            due: yield* KeyStore.renewalDue(account),
            // What the renewal seals to.
            listed: wrappers.map(({ statement }) => statement.id),
          }).toEqual({
            said: "confirmed",
            sessions: ended ? [student.session] : [student.session, other],
            due: true,
            listed: [
              `${account}-device`,
              ...(ended ? [] : [`${account}-other`]),
              `${account}-card-${second}`,
            ],
          });
        }),
    );

    it.effect(
      "an app one release back replaces a card that waits on another device, which then hears so",
      () =>
        Effect.gen(function* () {
          const vroni = yield* started("vroni", 70, true);
          const laptop = yield* signedIn("vroni", 1);
          yield* vroni.make(vroni.session, 72);
          yield* vroni.make(laptop, 73, {});

          expect({
            said: yield* vroni.confirm(vroni.session, 72),
            now: yield* KeyStoreTesting.cardsOf("vroni", [72, 73]),
          }).toEqual({ said: "unstaged", now: { cards: ["gone", "counts"], dead: 0 } });
        }),
    );

    // The phone was offline for longer than a sign-in stays fresh. "Not fresh" would leave its card
    // waiting for good, and the student without a word.
    it.effect("a card another one retired is refused as that, however old the sign-in", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const xenja = yield* started("xenja", 75, true);
        const laptop = yield* signedIn("xenja", 1);
        yield* xenja.make(xenja.session, 77);
        yield* xenja.make(laptop, 78);
        yield* xenja.confirm(laptop, 78);
        yield* sql`delete from key_renewal where account_id = 'xenja'`;
        yield* sql`update auth_session set "createdAt" = now() - interval '1 hour' where id = ${xenja.session}`;
        const late = yield* cardFrom("xenja-card-77", 77, xenja.keys);

        expect(
          reason(
            yield* Effect.flip(
              KeyStore.addWrapper("xenja", xenja.session, late, Option.some(loginOf(77))),
            ),
          ),
        ).toBe("statement");
      }),
    );

    // Confirming retires the old card, as only a fresh sign-in may (ADR 0025, ADR 0043).
    it.effect(
      "a session older than ten minutes confirms only the card it made, and a fresh one any whose code it knows",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const wim = yield* started("wim", 80, true);
          const laptop = yield* signedIn("wim", 30);
          const tablet = yield* signedIn("wim", 2);
          yield* wim.make(wim.session, 82);
          const older = yield* wim.confirm(laptop, 82);
          const wrongCode = yield* wim.confirm(tablet, 83);
          const untouched = yield* KeyStoreTesting.cardsOf("wim", [82]);

          // Writing the code down took longer than a fresh sign-in lasts.
          yield* sql`update auth_session set "createdAt" = now() - interval '1 hour' where id = ${wim.session}`;
          const own = yield* wim.confirm(wim.session, 82);

          yield* wim.make(tablet, 84);
          const another = yield* wim.confirm(wim.session, 84);
          const fresh = yield* wim.confirm(yield* signedIn("wim", 1), 84);

          expect({
            older,
            wrongCode,
            untouched: untouched.cards,
            own,
            another,
            fresh,
            now: yield* KeyStoreTesting.cardsOf("wim", [82, 84]),
          }).toEqual({
            older: "Keys.NotFresh",
            wrongCode: "unstaged",
            untouched: ["opens"],
            own: "confirmed",
            another: "Keys.NotFresh",
            fresh: "confirmed",
            now: { cards: ["gone", "counts"], dead: 0 },
          });
        }),
    );

    // Confirming retires the older card, and a renewal that has a card to go to leaves a passkey out.
    it.effect.each([
      { has: "nothing else", account: "wenke", fill: 300, late: "confirmed" },
      { has: "an older card", account: "wilma", fill: 310, late: "Keys.NotFresh" },
      { has: "a passkey", account: "wolke", fill: 320, late: "Keys.NotFresh" },
    ])(
      "a card confirmed an hour after it was made, beside $has: $late",
      ({ has, account, fill, late }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const student = yield* started(account, fill, true);

          if (has === "an older card") {
            yield* student.make(student.session, fill + 2);
            yield* student.confirm(student.session, fill + 2);
          }

          if (has === "a passkey") {
            yield* passkeyRow(account, `${account}-pk`, `${account}-cred`);
            const link = yield* passkey("link", `${account}-cred`, fill + 3, student.keys);
            yield* KeyStore.addWrapper(account, student.session, link, Option.none());
          }

          const maker = yield* signedIn(account, 1);
          const made = yield* student.make(maker, fill + 4);
          yield* sql`update auth_session set "createdAt" = now() - interval '1 hour' where id = ${maker}`;

          expect({ made, late: yield* student.confirm(maker, fill + 4) }).toEqual({
            made: "added",
            late,
          });
        }),
    );

    // The card that stays once the address goes. The old one never signed in, so nobody else can
    // have signed in with it, and the other devices stay signed in.
    it.effect(
      "a new card of an email account signs in once typed back, retires the old one and ends no session",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("romy");
          const romy = yield* firstDevice("romy", 250);
          const session = yield* signedIn("romy", 0);
          const laptop = yield* signedIn("romy", 30);

          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "romy",
              romy.record,
              Option.some({ wrapper: romy.device, session }),
            ),
          );
          yield* KeyStore.newCard(
            "romy",
            session,
            yield* cardFrom("romy-card-1", 251, romy.keys),
            loginOf(251),
          );

          const now = Effect.gen(function* () {
            const cards = yield* sql<{ readonly id: string }>`
              select id from key_wrapper
              where account_id = 'romy' and kind = ${Wrapper.kindByte.code}
            `;

            const sessions = yield* sql<{ readonly id: string }>`
              select id from auth_session where "userId" = 'romy' order by id
            `;

            return {
              opens: cards.map(({ id }) => id),
              signsIn: yield* CardLogins.signsIn("romy"),
              sessions: sessions.map(({ id }) => id),
              due: yield* KeyStore.renewalDue("romy"),
            };
          });

          const before = yield* now;

          const answer = yield* KeyStore.newCard(
            "romy",
            session,
            yield* cardFrom("romy-card-2", 252, romy.keys),
            loginOf(252),
            { confirms: true, signsIn: true },
          );

          const waiting = yield* now;
          const ended = yield* KeyStore.confirmCard("romy", session, loginOf(252));
          const both = [laptop, session].toSorted();

          const confirmed = yield* now;

          // Later, another account's student leaves such a card before typing it back, and
          // "Notfallkarte erstellen" makes it count without a login. Then nothing waits any more.
          yield* SchoolTesting.account("tina");
          const tina = yield* firstDevice("tina", 260);
          const tinas = yield* signedIn("tina", 0);

          yield* sql.withTransaction(
            KeyStore.publishFirst(
              "tina",
              tina.record,
              Option.some({ wrapper: tina.device, session: tinas }),
            ),
          );

          const left = yield* cardFrom("tina-card-1", 261, tina.keys);
          yield* KeyStore.newCard("tina", tinas, left, loginOf(261), { signsIn: true });
          const counts = yield* KeyStore.newCard("tina", tinas, left, loginOf(261));
          const stillStaged = (yield* KeyStore.state("tina", Option.some(tinas))).staged.length;
          yield* sql`delete from key_renewal where account_id = 'tina'`;

          // The app that confirms leaves nothing staged either.
          const next = yield* cardFrom("tina-card-2", 262, tina.keys);
          yield* KeyStore.newCard("tina", tinas, next, loginOf(262), { signsIn: true });

          const waits = yield* KeyStore.newCard("tina", tinas, next, loginOf(262), {
            confirms: true,
          });

          expect({
            before,
            answer,
            waiting,
            ended,
            confirmed,
            counts: [counts, stillStaged],
            waits: [waits, (yield* KeyStore.state("tina", Option.some(tinas))).staged.length],
          }).toEqual({
            before: { opens: ["romy-card-1"], signsIn: false, sessions: both, due: false },
            answer: "staged",
            waiting: before,
            ended: [],
            confirmed: { opens: ["romy-card-2"], signsIn: true, sessions: both, due: true },
            counts: ["added", 0],
            waits: ["added", 0],
          });
        }),
    );
    it.effect(
      "names the session that made a device wrapper, takes one per session, and keeps wrapper ids per account",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("ida");
          yield* SchoolTesting.account("jan");
          const ida = yield* firstDevice("ida", 70);
          const phone = yield* signedIn("ida", 600);
          const laptop = yield* signedIn("ida", 1);
          const first = Option.some({ wrapper: ida.device, session: phone });
          yield* sql.withTransaction(KeyStore.publishFirst("ida", ida.record, first));
          const second = yield* device("ida-laptop", 72, ida.keys);

          const refused = yield* Effect.flip(
            KeyStore.addWrapper("ida", phone, second, Option.none()),
          );

          yield* KeyStore.addWrapper("ida", laptop, second, Option.none());

          // Another account may pick the same id for its own wrapper.
          const jan = yield* firstDevice("jan", 73);
          const sameId = yield* device("ida-device", 74, jan.keys);
          const janSession = yield* signedIn("jan", 0);
          const janFirst = Option.some({ wrapper: sameId, session: janSession });
          yield* sql.withTransaction(KeyStore.publishFirst("jan", jan.record, janFirst));

          const made = yield* sql<{ readonly id: string; readonly session: string }>`
            select id, created_by_session as session from key_wrapper
            where account_id = 'ida' order by created_at, id
          `;

          expect({
            refused: refused._tag === "Keys.Invalid" ? refused.reason : refused._tag,
            made,
            jan: (yield* KeyStore.state("jan", Option.some(janSession))).wrappers.map(
              (wrapper) => wrapper.statement.id,
            ),
          }).toEqual({
            refused: "limit",
            made: [
              { id: "ida-device", session: phone },
              { id: "ida-laptop", session: laptop },
            ],
            jan: ["ida-device"],
          });
        }),
    );

    it.effect(
      "takes a seal only of its format's length, and a first wrapper only while generation 0 is the newest",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("kai");
          const kai = yield* firstDevice("kai", 80);
          const session = yield* signedIn("kai", 0);
          const first = Option.some({ wrapper: kai.device, session });
          yield* sql.withTransaction(KeyStore.publishFirst("kai", kai.record, first));
          const notfallkarte = yield* card("kai", kai.keys);
          const { seal } = notfallkarte;

          const cut = Keys.Sealed.make({
            statement: notfallkarte.statement,
            seal: Wrapper.Seal.make({
              format: seal.format,
              suite: seal.suite,
              wrapperId: seal.wrapperId,
              accountId: seal.accountId,
              generation: seal.generation,
              enc: seal.enc,
              ct: seal.ct.subarray(0, 59),
            }),
          });

          const short = yield* Effect.flip(KeyStore.addWrapper("kai", session, cut, Option.none()));
          const keys1 = yield* AccountKey.derive(secret(81), "kai", 1);
          const record1 = yield* AccountKey.record(keys1, { keys: kai.keys, record: kai.record });

          yield* sql`
            insert into account_key (account_id, generation, record)
            values ('kai', 1, ${yield* recordJson(record1)})
          `;

          const late = Option.some({
            wrapper: yield* device("kai-laptop", 82, kai.keys),
            session: yield* signedIn("kai", 1),
          });

          const renewed = yield* Effect.flip(
            sql.withTransaction(KeyStore.publishFirst("kai", kai.record, late)),
          );

          // A Seal's signatures are checked against the newest record.
          const newest = Option.map(yield* KeyStore.newest("kai"), (record) => record.generation);

          expect({
            short: short._tag === "Keys.Invalid" ? short.reason : short._tag,
            renewed: renewed._tag,
            newest,
          }).toEqual({ short: "seal", renewed: "Keys.ChainExists", newest: Option.some(1) });
        }),
    );
    it.effect(
      "starts no second chain for an account whose own notebook was sealed by another key, without a transaction too",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          // Asked by a session without a device wrapper, which changes no record.
          const records = (account: string) =>
            Effect.map(KeyStore.state(account, Option.none()), (state) => state.records.length);

          // The server lost Lea's key records, or never had them: her notebook still has its box.
          yield* SchoolTesting.account("lea");
          const lea = yield* firstDevice("lea", 90);
          const other = yield* firstDevice("lea", 91);
          yield* sealedNotebook("lea", lea.keys, lea.record);
          // Like the demo seed, outside any transaction.

          const second = yield* Effect.flip(
            KeyStore.publishFirst("lea", other.record, Option.none()),
          );

          const afterSecond = yield* records("lea");
          yield* sql.withTransaction(KeyStore.publishFirst("lea", lea.record, Option.none()));
          const [back] = (yield* KeyStore.state("lea", Option.none())).records;

          // A key epoch without a box to compare with, and a notebook Ole only reads, block nothing.
          yield* SchoolTesting.account("uta");
          const uta = yield* firstDevice("uta", 92);
          yield* sealedNotebook("uta", uta.keys, uta.record, { box: false });
          yield* KeyStore.publishFirst("uta", uta.record, Option.none());
          yield* SchoolTesting.account("ole");
          const ole = yield* firstDevice("ole", 93);
          const owner = yield* firstDevice("ole", 94);
          yield* sealedNotebook("ole", owner.keys, owner.record, { role: "reader" });
          yield* KeyStore.publishFirst("ole", ole.record, Option.none());

          expect({
            second: second._tag,
            afterSecond,
            back: back !== undefined && AccountKey.matches(lea.keys, back),
            uta: yield* records("uta"),
            ole: yield* records("ole"),
          }).toEqual({ second: "Keys.KeysLost", afterSecond: 0, back: true, uta: 1, ole: 1 });
        }),
    );

    // A push holds the account for share while it decides. A removal, or the console's end of the
    // account's sessions, that didn't wait for it could make the renewal due while the push still
    // commits under the old key.
    it.effect(
      "a removal and the console's end of an account's sessions wait for a push under way",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const waitsForPush = <E, R>(
            account: string,
            fill: number,
            end: (browser: string, phone: string) => Effect.Effect<unknown, E, R>,
          ) =>
            Effect.gen(function* () {
              yield* SchoolTesting.account(account);
              const keys = yield* firstDevice(account, fill);
              const browser = yield* signedIn(account, 0);
              const phone = yield* signedIn(account, 2);
              const first = Option.some({ wrapper: keys.device, session: browser });
              yield* sql.withTransaction(KeyStore.publishFirst(account, keys.record, first));
              const holding = yield* Deferred.make<void>();
              const release = yield* Deferred.make<void>();

              const push = yield* Effect.forkChild(
                sql.withTransaction(
                  AccountLock.hold(account, "share").pipe(
                    Effect.andThen(Deferred.succeed(holding, undefined)),
                    Effect.andThen(Deferred.await(release)),
                  ),
                ),
              );

              yield* Deferred.await(holding);
              const ending = yield* Effect.forkChild(end(browser, phone));

              const order = yield* Effect.raceFirst(
                Effect.as(DatabaseTesting.waiting(1), "waits"),
                Effect.as(Fiber.join(ending), "went ahead"),
              );

              yield* Deferred.succeed(release, undefined);
              yield* Fiber.join(push);
              yield* Fiber.join(ending);

              return { order, due: yield* KeyStore.renewalDue(account) };
            });

          expect({
            removal: yield* waitsForPush("uli", 180, (browser, phone) =>
              SignedInDevices.remove("uli", browser, phone),
            ),
            console: yield* waitsForPush("una", 186, () => Containment.endSessions("una")),
          }).toEqual({
            removal: { order: "waits", due: true },
            console: { order: "waits", due: true },
          });
        }),
    );

    it.effect("takes a link for a passkey a removal under way deletes, and keeps none", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* SchoolTesting.account("ulf");
        const ulf = yield* firstDevice("ulf", 190);
        const tablet = yield* signedIn("ulf", 0);
        const first = Option.some({ wrapper: ulf.device, session: tablet });
        yield* sql.withTransaction(KeyStore.publishFirst("ulf", ulf.record, first));
        yield* passkeyRow("ulf", "ulf-pk", "cred");
        const holding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        const removal = yield* Effect.forkChild(
          sql.withTransaction(
            AccountLock.hold("ulf", "update").pipe(
              Effect.andThen(sql`delete from auth_passkey where id = 'ulf-pk'`),
              Effect.andThen(Deferred.succeed(holding, undefined)),
              Effect.andThen(Deferred.await(release)),
            ),
          ),
        );

        yield* Deferred.await(holding);
        const link = yield* passkey("ulf-prf", "cred", 191, ulf.keys);

        const adding = yield* Effect.forkChild(
          KeyStore.addWrapper("ulf", tablet, link, Option.none()),
        );

        const order = yield* Effect.raceFirst(
          Effect.as(DatabaseTesting.waiting(1), "waits"),
          Effect.as(Fiber.join(adding), "went ahead"),
        );

        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(removal);

        expect({
          order,
          ended: yield* Fiber.join(adding),
          links:
            yield* sql`select id from key_wrapper where account_id = 'ulf' and kind = ${Wrapper.kindByte.prf}`,
        }).toEqual({ order: "waits", ended: [], links: [] });
      }),
    );

    // A public computer has no key of its own, so a passkey-only account's renewal there has nothing
    // but the new link to seal to.
    it.effect(
      "a renewal carries a new link for the passkey at hand, from a fresh sign-in and for a passkey the account has",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("zita");
          const first = yield* firstDevice("zita", 280);
          const phone = yield* signedIn("zita", 1);
          const publish = Option.some({ wrapper: first.device, session: phone });
          yield* sql.withTransaction(KeyStore.publishFirst("zita", first.record, publish));
          yield* passkeyRow("zita", "zita-pk", "cred");
          const old = yield* passkey("old", "cred", 81, first.keys);
          yield* KeyStore.addWrapper("zita", phone, old, Option.none());
          yield* sql`delete from auth_session where id = ${phone}`;
          yield* KeyStore.removed("zita");
          const computer = yield* KeyStoreTesting.signsIn("zita", "computer");
          const { wrappers } = yield* KeyStore.state("zita", Option.some(computer));

          const attempt = (links: Parameters<typeof renewal>[5]) =>
            renewal(first.keys, first.record, wrappers, [], [], links);

          const at = (credentialId: string) => [{ id: "new", credentialId, fill: 81 }];

          const answer = (
            session: string,
            { rotation }: Effect.Success<ReturnType<typeof attempt>>,
          ) =>
            KeyStore.rotateKept("zita", session, rotation).pipe(
              Effect.map((kept) => (kept.rotation.links === undefined ? "renewed" : "kept a link")),
              Effect.catch((error) => Effect.succeed(reason(error))),
            );

          const refused = {
            // As the app one release back sends it, which is left without a way in here.
            without: yield* answer(computer, yield* attempt([])),
            removedPasskey: yield* answer(computer, yield* attempt(at("cred-gone"))),
            oldSignIn: yield* answer(yield* signedIn("zita", 11), yield* attempt(at("cred"))),
            signedInBefore: yield* answer(yield* signedIn("zita", 5), yield* attempt(at("cred"))),
            due: yield* KeyStore.renewalDue("zita"),
          };

          const renewed = yield* attempt(at("cred"));
          const taken = yield* answer(computer, renewed);

          const found = yield* KeyStoreTesting.fetchSeals(
            "zita",
            Keys.Passkey.make({ credentialId: "cred" }),
          );

          const opens = yield* Effect.forEach(
            found.wrappers,
            ({ statement, seal }) =>
              Effect.map(
                Wrapper.recover("prf", secret(81), "zita", statement, seal, found.records),
                (keys) => [statement.id, AccountKey.matches(keys, renewed.record)],
              ),
            { concurrency: 1 },
          );

          expect({ wrappers, refused, taken, opens }).toEqual({
            wrappers: [],
            refused: {
              without: "statement",
              removedPasskey: "statement",
              oldSignIn: "statement",
              signedInBefore: "statement",
              due: true,
            },
            taken: "renewed",
            opens: [["new", true]],
          });
        }),
    );

    // Nobody may have the code of a card that waits, so it can't take the place of a passkey's link.
    it.effect.each([
      { keeps: "a card that waits, and no passkey's link", account: "keeps-ria", linked: true },
      {
        keeps: "a confirmed card, and no passkey's link",
        account: "keeps-rob",
        linked: true,
        confirmed: true,
        answer: "renewed",
      },
      {
        keeps: "the first card, where no passkey opened it",
        account: "keeps-ron",
        linked: false,
        answer: "renewed",
      },
    ])(
      "a public computer's renewal has to leave a way in that surely opens: $keeps",
      ({ account, linked, confirmed = false, answer = "statement" }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account(account);
          const first = yield* firstDevice(account, 310);
          const phone = yield* signedIn(account, 1);
          const publish = Option.some({ wrapper: first.device, session: phone });
          yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));
          yield* passkeyRow(account, `${account}-pk`, `${account}-cred`);

          if (linked) {
            const link = yield* passkey("link", `${account}-cred`, 311, first.keys);
            yield* KeyStore.addWrapper(account, phone, link, Option.none());
          }

          const waiting = yield* cardFrom("card", 312, first.keys);
          yield* KeyStore.newCard(account, phone, waiting, loginOf(312), { confirms: true });

          if (confirmed) yield* KeyStore.confirmCard(account, phone, loginOf(312));

          yield* sql`delete from auth_session where id = ${phone}`;
          yield* KeyStore.removed(account);
          const computer = yield* KeyStoreTesting.signsIn(account, "computer");
          const { wrappers } = yield* KeyStore.state(account, Option.some(computer));
          const { rotation } = yield* renewal(first.keys, first.record, wrappers, [], []);

          expect({
            sealed: rotation.wrappers.map(({ statement }) => statement.id),
            answer: yield* KeyStore.rotateKept(account, computer, rotation).pipe(
              Effect.as("renewed"),
              Effect.catch((error) => Effect.succeed(reason(error))),
            ),
            due: yield* KeyStore.renewalDue(account),
          }).toEqual({ sealed: ["card"], answer, due: answer !== "renewed" });
        }),
    );

    // A renewal leaves the passkey's link out. While that passkey is all the student has, a sign-in
    // by a reset's password mustn't bring one about before they had a day to notice.
    it.effect.each([
      { who: "a sign-in by the new password", account: "waits-ruth", waits: true },
      {
        who: "a sign-in by the passkey",
        account: "waits-rosa",
        way: "passkey" as const,
        waits: false,
      },
      { who: "the new password a day later", account: "waits-rena", hours: 25, waits: false },
      {
        who: "a student with a Notfallkarte",
        account: "waits-rike",
        card: "confirmed",
        waits: false,
      },
      {
        who: "a student with a card nobody confirmed",
        account: "waits-runa",
        card: "waits",
        waits: true,
      },
      { who: "a passkey that only signs in", account: "waits-romy", linked: false, waits: false },
    ])(
      "after a reset the renewal waits for $who: $waits",
      ({ account, way, hours = 1, card, linked = true, waits }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account(account);
          const first = yield* firstDevice(account, 60);
          const phone = yield* signedIn(account, 1);
          const publish = Option.some({ wrapper: first.device, session: phone });
          yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));
          yield* passkeyRow(account, `${account}-pk`, `${account}-cred`);

          const add = (session: string, wrapper: Keys.Sealed) =>
            KeyStore.addWrapper(account, session, wrapper, Option.none());

          if (linked) {
            yield* add(phone, yield* passkey("link", `${account}-cred`, 62, first.keys));
          }

          if (card !== undefined) yield* add(phone, yield* cardFrom("card", 63, first.keys));

          if (card === "waits") {
            yield* sql`
              update key_wrapper set unconfirmed_login = 'login'
              where account_id = ${account} and id = 'card'
            `;
          }

          const { hashes } = yield* Sessions.end(Sessions.Scope.Account({ account }));
          yield* KeyStore.removed(account, hashes);
          yield* sql`
            update auth_user set "passwordResetAt" = now() - make_interval(hours => ${hours})
            where id = ${account}
          `;
          const session = yield* KeyStoreTesting.signsIn(account, "computer", way);
          yield* add(session, yield* device("computer", 64, first.keys));
          const before = yield* KeyStore.state(account, Option.some(session));
          const { rotation } = yield* renewal(first.keys, first.record, before.wrappers, []);

          const answer = yield* KeyStore.rotateKept(account, session, rotation).pipe(
            Effect.as("renewed"),
            Effect.catch((error) => Effect.succeed(error._tag)),
          );

          expect({ says: before.renewalWaitsUntil !== null, answer }).toEqual({
            says: waits,
            answer: waits ? "Keys.Stale" : "renewed",
          });
        }),
    );

    // The server can't tell which passkey a link's key came from, so none gets the new key unseen.
    it.effect.each([
      { step: "the console's end of its sessions", account: "vera", fill: 240, keeps: false },
      { step: "a new password", account: "walt", fill: 246, keeps: false },
      { step: "a new Notfallkarte", account: "xandra", fill: 234, keeps: true },
    ] as const)(
      "$step makes an account's renewal due, whose key a passkey opens once it is used after it",
      ({ step, account, fill, keeps }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account(account);
          const first = yield* firstDevice(account, fill);
          const phone = yield* signedIn(account, 1);
          const laptop = yield* signedIn(account, 2);
          const credential = `${account}-credential`;
          const publish = Option.some({ wrapper: first.device, session: phone });
          yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));
          yield* passkeyRow(account, `${account}-passkey`, credential);

          const added = [
            [phone, yield* passkey("on-phone", credential, fill + 2, first.keys)],
            [laptop, yield* passkey("on-laptop", credential, fill + 3, first.keys)],
            [phone, yield* cardFrom("card", fill + 4, first.keys)],
          ] as const;

          for (const [session, wrapper] of added) {
            yield* KeyStore.addWrapper(account, session, wrapper, Option.none());
          }

          const tokens = yield* Effect.forEach([phone, laptop], tokenHash, { concurrency: 1 });

          switch (step) {
            case "the console's end of its sessions":
              yield* Containment.endSessions(account);
              break;
            case "a new password": {
              const { hashes } = yield* Sessions.end(Sessions.Scope.Account({ account }));
              yield* KeyStore.removed(account, hashes);
              break;
            }

            case "a new Notfallkarte": {
              const next = yield* cardFrom("card-2", fill + 5, first.keys);
              yield* KeyStore.newCard(account, phone, next, loginOf(fill));
            }
          }

          const ids = (wrappers: ReadonlyArray<{ readonly statement: Wrapper.Statement }>) =>
            wrappers.map(({ statement }) => statement.id);

          const now = Effect.gen(function* () {
            const state = yield* KeyStore.state(account, Option.none());
            const byPasskey = Keys.Passkey.make({ credentialId: credential });

            return {
              due: state.renewal,
              listed: ids(state.wrappers),
              untilRenewal: ids(state.untilRenewal),
              unlocks: ids((yield* KeyStoreTesting.fetchSeals(account, byPasskey)).wrappers),
            };
          });

          const [due] = yield* sql<{ readonly ended: ReadonlyArray<string> }>`
            select ended_sessions as ended from key_renewal where account_id = ${account}
          `;

          const whileDue = yield* now;
          // A device signs in, unlocks and renews.
          const session = yield* KeyStoreTesting.signsIn(account, "new");
          const own = yield* device("new", fill + 1, first.keys);
          yield* KeyStore.addWrapper(account, session, own, Option.none());
          const { wrappers } = yield* KeyStore.state(account, Option.some(session));
          const renewed = yield* renewal(first.keys, first.record, wrappers, []);
          yield* KeyStore.rotateKept(account, session, renewed.rotation);
          const after = yield* now;
          const again = yield* passkey("again", credential, fill + 2, renewed.next);
          yield* KeyStore.addWrapper(account, session, again, Option.none());

          const links = ["on-phone", "on-laptop"];
          // An email account's new card signs nobody out, so the phone keeps its key.
          const kept = keeps ? [`${account}-device`, "card-2"] : ["card"];

          expect({ ended: due?.ended.toSorted(), whileDue, after, used: yield* now }).toEqual({
            ended: keeps ? [] : tokens.toSorted(),
            whileDue: { due: true, listed: kept, untilRenewal: links, unlocks: links },
            after: { due: false, listed: [...kept, "new"], untilRenewal: [], unlocks: [] },
            used: {
              due: false,
              listed: [...kept, "new", "again"],
              untilRenewal: [],
              unlocks: ["again"],
            },
          });
        }),
    );

    // The console's end takes the account before any session, as a renewal does, so the two take
    // turns: a renewal that came first ends with its session, and one that waited finds it gone.
    it.effect(
      "the console's end and a renewal under way take turns, and a renewal is due after both",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          const race = (account: string, fill: number, consoleFirst: boolean) =>
            Effect.gen(function* () {
              yield* SchoolTesting.account(account);
              const first = yield* firstDevice(account, fill);
              const phone = yield* signedIn(account, 1);
              const laptop = yield* signedIn(account, 2);
              const publish = Option.some({ wrapper: first.device, session: phone });
              yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));
              const own = yield* device(`${account}-laptop`, fill + 1, first.keys);
              yield* KeyStore.addWrapper(account, laptop, own, Option.none());

              // A password change made a renewal due, and the phone is about to renew.
              yield* KeyStore.removed(account);
              const { wrappers } = yield* KeyStore.state(account, Option.some(phone));
              const renewed = yield* renewal(first.keys, first.record, wrappers, []);

              const renewing = Effect.as(
                KeyStore.rotateKept(account, phone, renewed.rotation),
                "renewed",
              );

              const ending = Effect.as(Containment.endSessions(account), "ended");

              const [one, other] = yield* DatabaseTesting.behind(
                AccountLock.hold(account, "update"),
                consoleFirst ? ending : renewing,
                consoleFirst ? renewing : ending,
              );

              return {
                settled: [DatabaseTesting.settled(one), DatabaseTesting.settled(other)],
                generation: (yield* KeyStore.state(account, Option.none())).records.length - 1,
                due: yield* KeyStore.renewalDue(account),
              };
            });

          expect({
            renewalFirst: yield* race("xaver", 260, false),
            consoleFirst: yield* race("yuna", 270, true),
          }).toEqual({
            renewalFirst: { settled: ["renewed", "ended"], generation: 1, due: true },
            consoleFirst: { settled: ["ended", "Keys.SignedOut"], generation: 0, due: true },
          });
        }),
    );

    // A sign-out deletes the session that staged a card while its read-back is under way. Without
    // the session held, the read-back went on and signed out the account's other devices.
    it.effect("a read-back waits for a sign-out of its session, then changes nothing", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* withoutAddress("nele");
        const nele = yield* firstDevice("nele", 190);
        const session = yield* signedIn("nele", 0);
        const laptop = yield* signedIn("nele", 3);
        const first = Option.some({ wrapper: nele.device, session });
        yield* sql.withTransaction(KeyStore.publishFirst("nele", nele.record, first));
        const old = yield* cardFrom("nele-card-1", 191, nele.keys);
        yield* KeyStore.addWrapper("nele", session, old, Option.some(loginOf(191)));
        const card = yield* cardFrom("nele-card-2", 192, nele.keys);
        yield* KeyStore.newCard("nele", session, card, loginOf(192));
        const holding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();

        const signOut = yield* Effect.forkChild(
          sql.withTransaction(
            sql`delete from auth_session where id = ${session}`.pipe(
              Effect.andThen(Deferred.succeed(holding, undefined)),
              Effect.andThen(Deferred.await(release)),
            ),
          ),
        );

        yield* Deferred.await(holding);

        const readBack = yield* Effect.forkChild(
          KeyStore.confirmCard("nele", session, loginOf(192)).pipe(
            Effect.as("confirmed"),
            Effect.catchTags({ "Keys.SignedOut": (error) => Effect.succeed(error._tag) }),
          ),
        );

        const order = yield* Effect.raceFirst(
          Effect.as(DatabaseTesting.someoneWaits, "the read-back waits"),
          Effect.as(Fiber.join(readBack), "the read-back went ahead"),
        );

        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(signOut);

        expect({
          order,
          readBack: yield* Fiber.join(readBack),
          signsIn: [
            Option.isSome(yield* CardLogins.owner(loginOf(191))),
            Option.isSome(yield* CardLogins.owner(loginOf(192))),
          ],
          sessions: (yield* sql<{ readonly id: string }>`
            select id from auth_session where "userId" = 'nele'
          `).map(({ id }) => id),
        }).toEqual({
          order: "the read-back waits",
          readBack: "Keys.SignedOut",
          signsIn: [true, false],
          sessions: [laptop],
        });
      }),
    );

    // recovery.md section 8, "Rotation": Rena's phone is lost. Her browser removes it and renews
    // her root key holding only that key and its own seed: no card, no PRF output.
    it.effect(
      "renews the root key after a removal: every other device and the card open it without the card, the removed one, the passkey links and the old seals are gone, and the notebook's next epoch keeps the old key",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("rena");
          const rena = yield* firstDevice("rena", 150);
          const browser = yield* signedIn("rena", 0);
          const phone = yield* signedIn("rena", 2);
          const ipad = yield* signedIn("rena", 3);
          const first = Option.some({ wrapper: rena.device, session: browser });
          yield* sql.withTransaction(KeyStore.publishFirst("rena", rena.record, first));

          const add = (session: string, wrapper: Keys.Sealed) =>
            KeyStore.addWrapper("rena", session, wrapper, Option.none());

          yield* add(phone, yield* device("rena-phone", 152, rena.keys));
          yield* add(ipad, yield* device("rena-ipad", 153, rena.keys));
          yield* passkeyRow("rena", "rena-pk-a", "cred-a");
          yield* passkeyRow("rena", "rena-pk-b", "cred-b");
          yield* add(browser, yield* passkey("rena-prf-a", "cred-a", 154, rena.keys));
          yield* add(browser, yield* passkey("rena-prf-b", "cred-b", 155, rena.keys));
          yield* add(browser, yield* cardFrom("rena-card", 156, rena.keys));
          const notebook = yield* sealedNotebook("rena", rena.keys, rena.record);

          yield* SignedInDevices.remove("rena", browser, phone);
          const before = yield* KeyStore.state("rena", Option.some(ipad));
          const renewed = yield* renewal(rena.keys, rena.record, before.wrappers, [notebook]);
          yield* KeyStore.rotate("rena", browser, renewed.rotation);
          const after = yield* KeyStore.state("rena", Option.some(browser));

          const opens = (kind: "prf" | "code", method: Keys.Method, fill: number, length = 32) =>
            Effect.gen(function* () {
              const found = yield* KeyStoreTesting.fetchSeals("rena", method);

              return yield* Effect.forEach(
                found.wrappers,
                ({ statement, seal }) =>
                  Effect.map(
                    Wrapper.recover(
                      kind,
                      secret(fill, length),
                      "rena",
                      statement,
                      seal,
                      found.records,
                    ),
                    (keys) => AccountKey.matches(keys, renewed.record),
                  ),
                { concurrency: 1 },
              );
            });

          const ipadSeal = yield* KeyStore.ownSeal("rena", ipad);

          const ipadKeys = Option.isNone(ipadSeal)
            ? false
            : AccountKey.matches(
                yield* Wrapper.renewed(
                  secret(153),
                  "rena-ipad",
                  rena.record,
                  ipadSeal.value.seal,
                  ipadSeal.value.records,
                ),
                renewed.record,
              );

          const seals = yield* sql<{ readonly wrapper: string; readonly generation: number }>`
            select wrapper_id as wrapper, generation from key_wrapper_seal
            where account_id = 'rena' order by wrapper_id
          `;

          const [stored] = yield* sql<{ readonly data: unknown }>`
            select data from sync_row
            where space_id = ${notebook.space} and tbl = '_key' and id = '1:rena'
          `;

          const box = yield* decodeBox(stored?.data);
          const epochs = yield* SpaceKey.openBox(box, notebook.space, renewed.next, renewed.record);
          // The thief holds the phone's root key and seed, and this database.

          const thief = yield* Effect.flip(
            SpaceKey.openBox(box, notebook.space, rena.keys, rena.record),
          );

          const [space] = yield* sql<{ readonly keyEpoch: number }>`
            select key_epoch as "keyEpoch" from space where id = ${notebook.space}
          `;

          expect({
            before: {
              renewal: before.renewal,
              wrappers: before.wrappers.map((each) => each.statement.id),
              untilRenewal: before.untilRenewal.map((each) => each.statement.id),
              own: before.wrappers.flatMap((each) => (each.own ? [each.statement.id] : [])),
            },
            after: {
              renewal: after.renewal,
              records: after.records.length,
              endorsed: yield* Effect.forEach(
                after.wrappers,
                ({ statement }) => Wrapper.verify(statement, renewed.record),
                { concurrency: 1 },
              ),
            },
            card: yield* opens("code", Keys.RecoveryCode.make({}), 156, 16),
            passkeys: [
              yield* opens("prf", Keys.Passkey.make({ credentialId: "cred-a" }), 154),
              yield* opens("prf", Keys.Passkey.make({ credentialId: "cred-b" }), 155),
            ],
            ipad: ipadKeys,
            phone: Option.isNone(yield* KeyStore.ownSeal("rena", phone)),
            seals,
            epochs: epochs.map((each) => each.epoch),
            oldKey: Redacted.value(epochs[1]?.key ?? secret(0)),
            thief: thief._tag,
            keyEpoch: space?.keyEpoch,
          }).toEqual({
            before: {
              renewal: true,
              wrappers: ["rena-device", "rena-ipad", "rena-card"],
              untilRenewal: ["rena-prf-a", "rena-prf-b"],
              own: ["rena-ipad"],
            },
            after: { renewal: false, records: 2, endorsed: [true, true, true] },
            card: [true],
            passkeys: [[], []],
            ipad: true,
            phone: true,
            seals: ["rena-card", "rena-device", "rena-ipad"].map((wrapper) => ({
              wrapper,
              generation: 1,
            })),
            epochs: [1, 0],
            oldKey: Redacted.value(notebook.key),
            thief: "E2ee.Untrusted",
            keyEpoch: 1,
          });
        }),
    );

    // The server derives the key pair of a passkey wrapper an empty PRF output made, so it opens
    // every seal to it (`scan-empty-prf`). A renewal must leave that wrapper behind.
    it.effect(
      "lists no passkey wrapper made from an empty PRF output and leaves it out of the passkey's cap, and the next renewal deletes it",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("eva");
          const eva = yield* firstDevice("eva", 230);
          const browser = yield* signedIn("eva", 0);
          const phone = yield* signedIn("eva", 2);
          yield* sql.withTransaction(KeyStore.publishFirst("eva", eva.record, Option.none()));

          const add = (session: string, wrapper: Keys.Sealed) =>
            KeyStore.addWrapper("eva", session, wrapper, Option.none());

          yield* passkeyRow("eva", "eva-pk", "cred");
          yield* passkeyRow("eva", "eva-pk-2", "cred-2");
          yield* add(
            browser,
            Keys.Sealed.make(yield* EmptyPrfWrapper.make("eva-prf", "cred", eva.keys)),
          );
          yield* add(browser, yield* cardFrom("eva-card", 231, eva.keys));
          const fills = [232, 233, 234, 235];

          // As many wrappers of the passkey's real output as `Keys.wrappersPerPasskey` allows.
          for (const fill of fills) {
            yield* add(browser, yield* passkey(`eva-prf-${fill}`, "cred", fill, eva.keys));
          }

          const before = yield* KeyStore.state("eva", Option.some(browser));
          yield* SignedInDevices.remove("eva", browser, phone);
          const due = yield* KeyStore.state("eva", Option.some(browser));
          const renewed = yield* renewal(eva.keys, eva.record, due.wrappers, []);
          yield* KeyStore.rotate("eva", browser, renewed.rotation);

          // An older build adds one again at its next sign-in: taken, and not kept.
          yield* add(
            browser,
            Keys.Sealed.make(yield* EmptyPrfWrapper.make("eva-prf-again", "cred-2", renewed.next)),
          );

          const stored = yield* sql<{ readonly id: string }>`
            select id from key_wrapper where account_id = 'eva' order by id
          `;

          expect({
            listed: before.wrappers.map((wrapper) => wrapper.statement.id),
            untilRenewal: due.untilRenewal.length,
            stored: stored.map((row) => row.id),
          }).toEqual({
            listed: ["eva-card", ...fills.map((fill) => `eva-prf-${fill}`)],
            untilRenewal: fills.length,
            stored: ["eva-card"],
          });
        }),
    );

    it.effect(
      "refuses a renewal that leaves out a wrapper, keeps the revoked one, skips a notebook's epoch, signs a box with the old key, isn't the next linked generation, or comes second, and a demo account's",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* SchoolTesting.account("sami");
          const sami = yield* firstDevice("sami", 160);
          const browser = yield* signedIn("sami", 0);
          const phone = yield* signedIn("sami", 2);
          const first = Option.some({ wrapper: sami.device, session: browser });
          yield* sql.withTransaction(KeyStore.publishFirst("sami", sami.record, first));
          yield* KeyStore.addWrapper(
            "sami",
            phone,
            yield* device("sami-phone", 161, sami.keys),
            Option.none(),
          );
          yield* KeyStore.addWrapper(
            "sami",
            browser,
            yield* cardFrom("sami-card", 162, sami.keys),
            Option.none(),
          );
          const notebook = yield* sealedNotebook("sami", sami.keys, sami.record);
          const withPhone = yield* KeyStore.state("sami", Option.some(browser));

          // Without a removal, nothing is due: a device can't drop a way in on its own.
          const notDue = yield* KeyStore.rotate(
            "sami",
            browser,
            (yield* renewal(sami.keys, sami.record, withPhone.wrappers, [notebook])).rotation,
          ).pipe(
            Effect.as("renewed"),
            Effect.catchTags({ "Keys.Stale": (error) => Effect.succeed(error._tag) }),
          );

          yield* SignedInDevices.remove("sami", browser, phone);
          const listed = (yield* KeyStore.state("sami", Option.some(browser))).wrappers;

          const good = yield* renewal(sami.keys, sami.record, listed, [notebook]);
          const { rotation } = good;

          const variant = (change: Partial<Keys.Rotation>) =>
            Keys.Rotation.make({
              record: change.record ?? rotation.record,
              wrappers: change.wrappers ?? rotation.wrappers,
              boxes: change.boxes ?? rotation.boxes,
            });

          const keptPhone = yield* renewal(sami.keys, sami.record, withPhone.wrappers, [notebook]);
          const cardSeal = rotation.wrappers.find((each) => each.statement.id === "sami-card");
          const deviceSeal = rotation.wrappers.find((each) => each.statement.id !== "sami-card");

          const oldBox = yield* SpaceKey.box(
            notebook.space,
            [{ epoch: 1, key: yield* SpaceKey.generate }],
            sami.record,
            sami.keys,
          );

          const unlinked = yield* AccountKey.record(good.next, "first");
          const skipped = yield* AccountKey.derive(secret(163), "sami", 2);

          const outcome = (attempt: Keys.Rotation, account = "sami", session = browser) =>
            KeyStore.rotate(account, session, attempt).pipe(
              Effect.as("renewed"),
              Effect.catchTags({
                "Keys.Stale": (error) => Effect.succeed(error._tag),
                "Keys.SignedOut": (error) => Effect.succeed(error._tag),
                "Keys.Invalid": (error) => Effect.succeed(`${error._tag} ${error.reason}`),
              }),
            );

          const refused = {
            missing: yield* outcome(variant({ wrappers: rotation.wrappers.slice(0, 1) })),
            removedKept: yield* outcome(keptPhone.rotation),
            // A request the removal overtook.
            fromRemoved: yield* outcome(rotation, "sami", phone),
            otherSeal: yield* outcome(
              variant({
                wrappers: [
                  deviceSeal ?? cardSeal,
                  Keys.Sealed.make({
                    statement: cardSeal?.statement ?? sami.device.statement,
                    seal: deviceSeal?.seal ?? sami.device.seal,
                  }),
                ].filter((each) => each !== undefined),
              }),
            ),
            noBox: yield* outcome(variant({ boxes: [] })),
            oldBox: yield* outcome(variant({ boxes: [oldBox] })),
            unlinked: yield* outcome(variant({ record: unlinked })),
            skipped: yield* outcome(
              variant({ record: yield* AccountKey.record(skipped, "first") }),
            ),
            records: (yield* KeyStore.state("sami", Option.some(browser))).records.length,
          };

          // Two devices renew at once: the first wins, and the second hears `Stale`.
          const other = yield* renewal(sami.keys, sami.record, listed, [notebook]);

          const race = yield* Effect.all([outcome(rotation), outcome(other.rotation)], {
            concurrency: "unbounded",
          });

          // A demo account's root key never changes, and a removal makes nothing due.
          yield* SchoolTesting.account("demo-sami");
          yield* sql`insert into demo_account (account_id, persona) values ('demo-sami', 'sami')`;
          const demo = yield* firstDevice("demo-sami", 164);
          yield* KeyStore.publishFirst("demo-sami", demo.record, Option.none());
          yield* KeyStore.removed("demo-sami");
          const demoDue = yield* KeyStore.renewalDue("demo-sami");
          const demoRenewal = yield* renewal(demo.keys, demo.record, [], []);
          const demoSession = yield* signedIn("demo-sami", 0);

          expect({
            refused,
            race: race.toSorted(),
            notDue,
            demoDue,
            demo: yield* outcome(demoRenewal.rotation, "demo-sami", demoSession),
          }).toEqual({
            refused: {
              missing: "Keys.Stale",
              removedKept: "Keys.Stale",
              fromRemoved: "Keys.SignedOut",
              otherSeal: "Keys.Invalid seal",
              noBox: "Keys.Stale",
              oldBox: "Keys.Invalid box",
              unlinked: "Keys.Invalid record",
              skipped: "Keys.Stale",
              records: 1,
            },
            race: ["Keys.Stale", "renewed"],
            notDue: "Keys.Stale",
            demoDue: false,
            demo: "Keys.Invalid record",
          });
        }),
    );

    it.effect(
      "a device's wrapper counts while its session lasts, the device sends its key again from a new session, and any removal makes a renewal due, which drops the old wrapper",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* withoutAddress("ivo");
          const ivo = yield* firstDevice("ivo", 170);
          const replaced = yield* signedIn("ivo", 0);
          const first = Option.some({ wrapper: ivo.device, session: replaced });
          yield* sql.withTransaction(KeyStore.publishFirst("ivo", ivo.record, first));

          const ids = (asking: string) =>
            Effect.map(KeyStore.state("ivo", Option.some(asking)), (state) =>
              state.wrappers.map((each) => each.statement.id),
            );

          // "Kurz bestätigen" replaced the session the device's wrapper is bound to.
          yield* sql`delete from auth_session where id = ${replaced}`;
          const session = yield* signedIn("ivo", 1);
          const unbound = yield* ids(session);
          const noSeal = Option.isNone(yield* KeyStore.ownSeal("ivo", session));

          const again = yield* Wrapper.create(
            { id: "ivo-device-2", kind: "device", place: "", credentialId: "" },
            secret(171),
            ivo.keys,
          );

          yield* KeyStore.addWrapper("ivo", session, Keys.Sealed.make(again), Option.none());
          const rebound = yield* ids(session);
          const ownSeal = Option.isSome(yield* KeyStore.ownSeal("ivo", session));

          // A public computer holds the key without a wrapper; removing it makes a renewal due too.
          const publicComputer = yield* signedIn("ivo", 2);
          const dueBefore = (yield* KeyStore.state("ivo", Option.some(session))).renewal;
          yield* SignedInDevices.remove("ivo", session, publicComputer);
          const dueAfter = (yield* KeyStore.state("ivo", Option.some(session))).renewal;

          // A key write from the removed session finds it gone.
          const fromRemoved = yield* Effect.flip(
            KeyStore.addWrapper(
              "ivo",
              publicComputer,
              yield* device("ivo-public", 173, ivo.keys),
              Option.none(),
            ),
          );

          const renewed = yield* renewal(
            ivo.keys,
            ivo.record,
            (yield* KeyStore.state("ivo", Option.some(session))).wrappers,
            [],
          );

          yield* KeyStore.rotate("ivo", session, renewed.rotation);

          const rows = yield* sql<{ readonly id: string }>`
            select id from key_wrapper where account_id = 'ivo' order by id
          `;

          expect({
            unbound,
            noSeal,
            rebound,
            ownSeal,
            due: [
              dueBefore,
              dueAfter,
              (yield* KeyStore.state("ivo", Option.some(session))).renewal,
            ],
            fromRemoved: fromRemoved._tag,
            rows: rows.map((row) => row.id),
          }).toEqual({
            unbound: [],
            noSeal: true,
            rebound: ["ivo-device-2"],
            ownSeal: true,
            due: [false, true, false],
            fromRemoved: "Keys.SignedOut",
            rows: ["ivo-device-2"],
          });
        }),
    );

    // ADR 0036: Kian's phone staged a new card, then his laptop removed his tablet and renewed the
    // root key. The read-back used to send the card under the new key itself, a seal no fresh
    // sign-in approved and no one can check, so a card that opens nothing could become his only one.
    it.effect(
      "a card staged before a renewal gets the new key from it, and typed back without a fresh sign-in opens it; a renewal that leaves it out ends its staging, and one that seals it wrongly is refused",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          // `restage`: "Kurz bestätigen" stages the card again from a fresh session before the removal,
          // and signing out the session it replaced failed.
          const staging = (account: string, fill: number, restage = false) =>
            Effect.gen(function* () {
              yield* withoutAddress(account);
              const first = yield* firstDevice(account, fill);
              const phone = yield* signedIn(account, 0);
              const laptop = yield* signedIn(account, 1);
              const tablet = yield* signedIn(account, 2);
              const publish = Option.some({ wrapper: first.device, session: phone });
              yield* sql.withTransaction(KeyStore.publishFirst(account, first.record, publish));
              const own = yield* device(`${account}-laptop`, fill + 4, first.keys);
              yield* KeyStore.addWrapper(account, laptop, own, Option.none());
              const old = yield* cardFrom(`${account}-card-1`, fill + 2, first.keys);
              yield* KeyStore.addWrapper(account, phone, old, Option.some(loginOf(fill + 2)));
              const card = yield* cardFrom(`${account}-card-2`, fill + 3, first.keys);
              yield* KeyStore.newCard(account, phone, card, loginOf(fill + 3));
              const fresh = yield* signedIn(account, 3);

              if (restage) yield* KeyStore.newCard(account, fresh, card, loginOf(fill + 3));
              yield* SignedInDevices.remove(account, laptop, tablet);
              const before = yield* KeyStore.state(account, Option.some(laptop));

              const renewed = yield* renewal(
                first.keys,
                first.record,
                before.wrappers,
                [],
                before.staged,
              );

              // Writing the code down took longer than a fresh sign-in lasts.
              const later = sql`
                update auth_session set "createdAt" = now() - interval '1 hour' where id = ${phone}
              `;

              return { ...first, phone, laptop, fresh, card, before, renewed, later };
            });

          const kian = yield* staging("kian", 220);
          const [sealed] = kian.renewed.rotation.staged ?? [];
          const [laptopWrapper] = kian.renewed.rotation.wrappers;

          const outcome = (staged: ReadonlyArray<Keys.Sealed>) =>
            KeyStore.rotate("kian", kian.laptop, withStaged(kian.renewed.rotation, staged)).pipe(
              Effect.as("renewed"),
              Effect.catchTags({
                "Keys.Stale": (error) => Effect.succeed(error._tag),
                "Keys.Invalid": (error) => Effect.succeed(`${error._tag} ${error.reason}`),
              }),
            );

          const refused =
            sealed === undefined || laptopWrapper === undefined
              ? "nothing staged"
              : {
                  otherSeal: yield* outcome([
                    Keys.Sealed.make({ statement: sealed.statement, seal: laptopWrapper.seal }),
                  ]),
                  oldKey: yield* outcome([kian.card]),
                  otherCard: yield* outcome([
                    yield* cardFrom("kian-card-2", 225, kian.renewed.next),
                  ]),
                  // The laptop read the state before the phone staged its card.
                  missing: yield* outcome([]),
                };

          yield* KeyStore.rotate("kian", kian.laptop, kian.renewed.rotation);
          yield* kian.later;
          yield* KeyStore.confirmCard("kian", kian.phone, loginOf(223));
          // A new phone opens the notebook with the new card.
          const found = yield* KeyStoreTesting.fetchSeals("kian", Keys.RecoveryCode.make({}));

          const opens = yield* Effect.forEach(
            found.wrappers,
            ({ statement, seal }) =>
              Effect.map(
                Wrapper.recover("code", secret(223, 16), "kian", statement, seal, found.records),
                (keys) => [statement.id, AccountKey.matches(keys, kian.renewed.record)] as const,
              ),
            { concurrency: 1 },
          );

          // The release before renews without the staged card.
          const lotte = yield* staging("lotte", 230);

          const waits = sql<{
            readonly login: string;
            readonly statement: string;
            readonly seal: string;
          }>`
            select login, statement::text, seal::text from pending_card
            where session_id = ${lotte.phone}
          `;

          const [left] = yield* waits;
          yield* KeyStore.rotate("lotte", lotte.laptop, withStaged(lotte.renewed.rotation));
          const dropped = (yield* waits).length === 0;
          yield* lotte.later;

          const unstaged = yield* Effect.flip(
            KeyStore.confirmCard("lotte", lotte.phone, loginOf(233)),
          );

          // A renewal by the server before this release left the staging under the old key.
          if (left !== undefined) {
            yield* sql`
              insert into pending_card (session_id, login, statement, seal)
              values (${lotte.phone}, ${left.login}, ${left.statement}::jsonb, ${left.seal}::jsonb)
            `;
          }

          const behind = yield* Effect.flip(
            KeyStore.confirmCard("lotte", lotte.phone, loginOf(233)),
          );

          // Mats's card is staged twice. The newer staging waits, and the renewal goes through.
          const mats = yield* staging("mats", 240, true);
          const { fresh } = mats;
          yield* KeyStore.rotate("mats", mats.laptop, mats.renewed.rotation);

          const superseded = yield* Effect.flip(
            KeyStore.confirmCard("mats", mats.phone, loginOf(243)),
          );

          yield* KeyStore.confirmCard("mats", fresh, loginOf(243));

          expect({
            staged: kian.before.staged.map((statement) => statement.id),
            refused,
            opens,
            signsIn: [
              Option.isSome(yield* CardLogins.owner(loginOf(222))),
              Option.isSome(yield* CardLogins.owner(loginOf(223))),
            ],
            lotte: {
              dropped,
              unstaged: reason(unstaged),
              behind: reason(behind),
              oldSignsIn: Option.isSome(yield* CardLogins.owner(loginOf(232))),
              waiting: (yield* KeyStore.state("lotte", Option.some(lotte.laptop))).staged.length,
            },
            mats: {
              staged: mats.before.staged.map((statement) => statement.id),
              superseded: reason(superseded),
              signsIn: Option.isSome(yield* CardLogins.owner(loginOf(243))),
            },
          }).toEqual({
            staged: ["kian-card-2"],
            refused: {
              otherSeal: "Keys.Invalid seal",
              oldKey: "Keys.Invalid statement",
              otherCard: "Keys.Invalid statement",
              missing: "Keys.Stale",
            },
            opens: [["kian-card-2", true]],
            signsIn: [false, true],
            lotte: {
              dropped: true,
              unstaged: "unstaged",
              behind: "unstaged",
              oldSignsIn: true,
              waiting: 0,
            },
            mats: { staged: ["mats-card-2"], superseded: "unstaged", signsIn: true },
          });
        }),
    );
  });
  // Pia replaces her Notfallkarte on her phone while her laptop adds its own wrapper and fetches
  // seals. The replacement holds her logins for update from its start, so the others wait for it
  // instead of holding her logins while it waits for her key record.
  layer(Layer.mergeAll(pausing, TestCrypto.layer("KeyStore.test"), KeyStoreTesting.receipts))(
    (it) => {
      it.effect("a card replacement and other key writes of the account all finish", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const pause = yield* Pause;
          yield* withoutAddress("pia");
          const pia = yield* firstDevice("pia", 140);
          const session = yield* signedIn("pia", 0);
          const laptopSession = yield* signedIn("pia", 1);
          const first = Option.some({ wrapper: pia.device, session });
          yield* sql.withTransaction(KeyStore.publishFirst("pia", pia.record, first));
          yield* KeyStore.addWrapper(
            "pia",
            session,
            yield* cardFrom("pia-card-1", 141, pia.keys),
            Option.some(loginOf(41)),
          );

          // The next card's replacement stops after its locks, when it asks for its login's row id.
          yield* Ref.set(pause.armed, 1);

          const replacing = yield* Effect.forkChild(
            KeyStore.addWrapper(
              "pia",
              session,
              yield* cardFrom("pia-card-2", 142, pia.keys),
              Option.some(loginOf(42)),
            ),
          );

          yield* Queue.take(pause.held);

          const laptop = yield* Effect.forkChild(
            KeyStore.addWrapper(
              "pia",
              laptopSession,
              yield* device("pia-laptop", 143, pia.keys),
              Option.none(),
            ),
          );

          const fetching = yield* Effect.forkChild(
            KeyStore.fetchSeals("pia", session, Keys.RecoveryCode.make({})),
          );

          // Both wait for the replacement's locks before it goes on.
          yield* DatabaseTesting.waiting(2);

          yield* Queue.offer(pause.release, undefined);

          const exits = {
            replacing: yield* Fiber.await(replacing),
            laptop: yield* Fiber.await(laptop),
            fetching: yield* Fiber.await(fetching),
          };

          // The new card's login ended the laptop's session, so its wrapper finds it gone.
          expect({
            replacing: Exit.isSuccess(exits.replacing),
            laptop: Exit.isFailure(exits.laptop) ? Cause.squash(exits.laptop.cause) : "success",
            fetching: Exit.isSuccess(exits.fetching),
            card: Option.isSome(yield* CardLogins.owner(loginOf(42))),
          }).toEqual({
            replacing: true,
            laptop: Keys.SignedOut.make(),
            fetching: true,
            card: true,
          });
        }),
      );

      // Rio replaces his card on his phone (a), then again on his laptop (b), which waits for (a).
      // While (b) replaces, a seal fetch comes in, after (a)'s new login was in place.
      // PR 3 of ways-in: a card that retires another makes a renewal due, so a second replacement
      // queued behind it waits for that renewal.
      it.effect(
        "a second replacement and a seal fetch queued behind a replacement all finish, the second refused until the renewal",
        () =>
          Effect.gen(function* () {
            const pause = yield* Pause;
            const rio = yield* cardAccount("rio", 150);
            yield* Ref.set(pause.armed, 1);

            const a = yield* Effect.forkChild(rio.replace("rio-card-2", 152, loginOf(52)));
            yield* Queue.take(pause.held);
            const b = yield* Effect.forkChild(rio.replace("rio-card-3", 153, loginOf(53)));
            yield* DatabaseTesting.waiting(1);

            const fetching = yield* Effect.forkChild(
              KeyStore.fetchSeals("rio", "rio-0", Keys.RecoveryCode.make({})),
            );

            yield* DatabaseTesting.waiting(2);
            yield* Queue.offer(pause.release, undefined);

            expect({
              a: Exit.isSuccess(yield* Fiber.await(a)),
              b: Exit.match(yield* Fiber.await(b), {
                onSuccess: () => "replaced",
                onFailure: (cause) => Option.map(Cause.findErrorOption(cause), reason),
              }),
              fetching: Exit.isSuccess(yield* Fiber.await(fetching)),
              card: Option.isSome(yield* CardLogins.owner(loginOf(52))),
              due: yield* KeyStore.renewalDue("rio"),
            }).toEqual({
              a: true,
              b: Option.some("Keys.Stale"),
              fetching: true,
              card: true,
              due: true,
            });
          }),
      );

      // Someone signed in with Noor's old card asks to delete her account while she replaces the
      // card. The deletion waits for the replacement, which ends that session, and then refuses.
      it.effect("a deletion queued behind a replacement checks its sign-in after it", () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const pause = yield* Pause;
          const noor = yield* cardAccount("noor", 180);
          const finder = yield* signedIn("noor", 1);

          yield* Ref.set(pause.armed, 1);
          const replacing = yield* Effect.forkChild(noor.replace("noor-card-2", 182, loginOf(82)));
          yield* Queue.take(pause.held);

          const fresh = Effect.flatMap(FreshSignIn.isFresh("noor", finder), (isFresh) =>
            isFresh ? Effect.void : Effect.fail("not-fresh" as const),
          );

          const deleting = yield* Effect.forkChild(
            Deletion.run("noor", { listed: true, guard: fresh }).pipe(
              Effect.provide(Deletion.ended),
            ),
          );

          yield* DatabaseTesting.waiting(1);
          yield* Queue.offer(pause.release, undefined);

          expect({
            replacing: Exit.isSuccess(yield* Fiber.await(replacing)),
            deleting: Exit.match(yield* Fiber.await(deleting), {
              onSuccess: () => "deleted",
              onFailure: (cause) => Cause.findErrorOption(cause),
            }),
            left: (yield* sql`select 1 from auth_user where id = 'noor'`).length,
          }).toEqual({ replacing: true, deleting: Option.some("not-fresh"), left: 1 });
        }),
      );

      // Sia replaces her card, and her deletion queues behind it. Right after, a device signs in with
      // the new card, through Better Auth's own pool for its session.
      it.effect(
        "a deletion queued behind a replacement, and a card sign-in after it, all finish",
        () =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const pause = yield* Pause;
            const sia = yield* cardAccount("sia", 170);

            const [database] = yield* sql<{
              readonly name: string;
            }>`select current_database() as name`;

            const socket = encodeURIComponent(Postgres18.socket ?? "");

            const pool = yield* Effect.acquireRelease(
              Effect.sync(
                () =>
                  new Pool({
                    connectionString: `postgresql://postgres@localhost/${database?.name}?host=${socket}`,
                    statement_timeout: 15_000,
                  }),
              ),
              (opened) => Effect.promise(() => opened.end()),
            );

            yield* Ref.set(pause.armed, 1);
            const replacing = yield* Effect.forkChild(sia.replace("sia-card-2", 172, loginOf(72)));
            yield* Queue.take(pause.held);

            const deleting = yield* Effect.forkChild(
              Deletion.run("sia", { listed: true }).pipe(Effect.provide(Deletion.ended)),
            );

            yield* DatabaseTesting.waiting(1);
            yield* Queue.offer(pause.release, undefined);

            const signingIn = yield* Effect.forkChild(
              CardLogins.signingIn(loginOf(72), (account) =>
                Effect.tryPromise(() =>
                  pool.query(
                    `insert into auth_session (id, "expiresAt", token, "userId")
                 values ('sia-card-session', now() + interval '1 day', 'token-sia-card', $1)`,
                    [account],
                  ),
                ),
              ),
            );

            const finished = (fiber: Fiber.Fiber<unknown, unknown>) =>
              Fiber.await(fiber).pipe(
                Effect.timeoutOption("10 seconds"),
                Effect.map(Option.exists(Exit.isSuccess)),
              );

            expect({
              replacing: yield* finished(replacing),
              deleting: yield* finished(deleting),
              signingIn: yield* finished(signingIn),
              left: Number(
                (yield* sql<{ readonly count: number }>`
            select (select count(*) from auth_user where id = 'sia')
              + (select count(*) from auth_account where "userId" = 'sia')
              + (select count(*) from auth_session where "userId" = 'sia')
              + (select count(*) from account_key where account_id = 'sia') as count
          `)[0]?.count,
              ),
            }).toEqual({ replacing: true, deleting: true, signingIn: true, left: 0 });
          }),
      );
    },
  );
});

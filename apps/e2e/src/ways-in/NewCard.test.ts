import { describe, expect, layer } from "@effect/vitest";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { NotebookKeysTesting } from "@stu/app/src/features/keys/NotebookKeysTesting.ts";
import { LateCard } from "@stu/app/src/features/ways-in/LateCard.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { Keychain } from "@stu/app/src/infra/keychain/Keychain.ts";
import { CardLogins } from "@stu/server/src/auth/CardLogins.ts";
import { WithoutAddress } from "@stu/server/src/auth/WithoutAddress.ts";
import { KeyStore } from "@stu/server/src/keys/KeyStore.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { RecoveryCode, Wrapper } from "@stu/e2ee";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AppServerTesting } from "../device/AppServerTesting.ts";

type Device = Effect.Success<ReturnType<typeof AppServerTesting.device>>;

/** A device of `account` that signed in `minutes` ago, online. */
const signedIn = Effect.fnUntraced(function* (
  account: string,
  minutes: number,
  options: AppServerTesting.Options = {},
) {
  const session = yield* KeyStoreTesting.signedIn(account, minutes);
  const device = yield* AppServerTesting.device(account, session, options);
  yield* device.online;

  return device;
});

/** `signedIn`, whose key calls stop arriving while `offline` holds true. */
const onAndOff = Effect.fnUntraced(function* (account: string, minutes: number) {
  const offline = MutableRef.make(false);

  const device = yield* signedIn(account, minutes, {
    network: () => (MutableRef.get(offline) ? "loses the call" : "delivers"),
  });

  return { ...device, offline: (now: boolean) => Effect.sync(() => MutableRef.set(offline, now)) };
});

/** Starts the account's notebook on its first device, with one homework. */
const written = Effect.fnUntraced(function* (account: string, first: Device) {
  yield* first.run(NotebookKeys.settle);
  yield* first.settled;

  yield* first.write(
    yield* AppServerTesting.decodeHomework({
      notebook: `notebook-${account}`,
      id: "7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55",
      courseId: "MA23",
      title: "Seite 42",
      dueOn: "2027-01-11",
    }),
  );
  yield* first.settled;
});

/** `written`, with the student's own passkey. */
const started = Effect.fnUntraced(function* <D extends Device>(account: string, first: D) {
  yield* written(account, first);
  yield* AppServerTesting.passkeyRow(account, "own");
  yield* first.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-own`, output));

  return first;
});

const output = Redacted.make(new Uint8Array(32).fill(7));

const withPasskey = (account: string) =>
  NotebookKeys.usePasskey(`${account}-cred-own`, Option.some(output));

const isProblem = Schema.is(NotebookKeys.Problem);

/** `done`, or why the key step refused. */
const outcome = <A, E, R>(step: Effect.Effect<A, E | NotebookKeys.Problem, R>) =>
  step.pipe(
    Effect.as<string>("done"),
    Effect.catchIf(isProblem, ({ reason }) => Effect.succeed<string>(reason)),
  );

/** What the card opens on another new device. */
const opensElsewhere = Effect.fnUntraced(function* (
  account: string,
  minutes: number,
  card: Pick<NotebookKeys.NewCard, "text">,
) {
  const device = yield* signedIn(account, minutes);
  const code = Redacted.value(card.text);
  const said = yield* device.run(outcome(NotebookKeys.unlockWithCode(code)));

  if (said === "done") yield* device.settled;

  return { said, homework: yield* device.homework };
});

const opened = { said: "done", homework: ["Seite 42"] };
const closed = { said: "no-match", homework: [] };

/** A sign-up with a card: the account signs in with it, and the device keeps it to send. */
const signsUpByCard = Effect.fnUntraced(function* (account: string, device: Device) {
  const sql = yield* SqlClient.SqlClient;
  const code = (yield* RecoveryCode.generate).bytes;
  const login = Redacted.value(yield* NotebookKeys.cardLogin(code));
  yield* sql.withTransaction(CardLogins.add(account, yield* CardLogins.digest(login)));
  yield* device.run(NotebookKeys.takeCard({ code, endsAtSaved: false, unsaved: true }));

  return { text: RecoveryCode.text(code) };
});

/** Signs in with the code of `card`, as for "Kurz bestätigen" (`KeysState.withCard`). */
const signsInWith = Effect.fnUntraced(function* (
  device: Device,
  session: string,
  card: Pick<NotebookKeys.NewCard, "text">,
) {
  const code = yield* NotebookKeys.typedCard(Redacted.value(card.text));
  yield* device.confirm(session);
  yield* device.run(NotebookKeys.takeCard({ code, endsAtSaved: false, unsaved: false }));
});

/** What Better Auth and `onPasswordReset` do, before the sign-in with the new password. */
const resetsPassword = Effect.fnUntraced(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.andThen(
      sql`delete from auth_session where "userId" = ${account}`,
      KeyStore.authSteps.removed(account),
    ),
  );
});

/** Whether "Geräte und Schlüssel" counts a Notfallkarte on the device. */
const countsCard = (device: Device) =>
  Effect.map(device.run(NotebookKeys.summary), NotebookKeys.holdsCard);

/** What the card step shows on the device: a code to keep, that another card counts, or nothing. */
const cardStep = (device: Device) =>
  Effect.map(
    device.run(NotebookKeys.pendingCard),
    Option.match({
      onNone: () => "nothing",
      onSome: (card) =>
        NotebookKeys.inCardStep(card) ? (card.replaced ? "replaced" : "the code") : "nothing",
    }),
  );

describe.skipIf((Postgres18.socket ?? null) === null)("A new Notfallkarte", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    // S2: the server had retired the old card, and the new code was in the tab's memory only.
    it.effect("on a public computer whose answer got lost leaves the old card opening", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("pia");
        const phone = yield* started("pia", yield* signedIn("pia", 1));
        const old = yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeysTesting.cardSaved);

        const library = yield* signedIn("pia", 0, {
          publicComputer: true,
          network: (body) => (body.includes("Keys.newCard") ? "loses the answer" : "delivers"),
        });

        yield* library.run(NotebookKeys.unlockWithCode(Redacted.value(old.text)));
        const said = yield* library.run(outcome(NotebookKeys.replaceCard));

        // The tab closes.
        expect({ said, old: yield* opensElsewhere("pia", 3, old) }).toEqual({
          said: "offline",
          old: opened,
        });
      }),
    );

    // S5: "Fertig" went through on the phone, and the student filed a dead card.
    it.effect.each([
      { account: "uli", first: "laptop" },
      { account: "uta", first: "phone" },
    ])(
      "opens the notebook only if its device was the first to confirm: the $first was",
      ({ account, first }) =>
        Effect.gen(function* () {
          yield* AppServerTesting.student(account);
          const phone = yield* started(account, yield* signedIn(account, 5));
          const laptop = yield* signedIn(account, 0);
          yield* laptop.run(withPasskey(account));
          yield* laptop.settled;
          const onPhone = yield* phone.run(NotebookKeys.replaceCard);
          const onLaptop = yield* laptop.run(NotebookKeys.replaceCard);
          const order = first === "phone" ? [phone, laptop] : [laptop, phone];

          for (const device of order) yield* device.run(NotebookKeysTesting.cardSaved);

          const wins = { opens: opened, says: "nothing" };
          const loses = { opens: closed, says: "replaced" };

          expect({
            phone: {
              opens: yield* opensElsewhere(account, 3, onPhone),
              says: yield* cardStep(phone),
            },
            laptop: {
              opens: yield* opensElsewhere(account, 4, onLaptop),
              says: yield* cardStep(laptop),
            },
          }).toEqual(
            first === "phone" ? { phone: wins, laptop: loses } : { phone: loses, laptop: wins },
          );
        }),
    );

    // S6: the first start showed the code, the student closed the app, and the laptop said
    // "Abgesichert".
    it.effect("counts on another device once its code was typed somewhere, not before", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("vic");
        const phone = yield* started("vic", yield* signedIn("vic", 5));
        const card = yield* phone.run(NotebookKeys.firstCard);
        const laptop = yield* signedIn("vic", 0);
        yield* laptop.run(withPasskey("vic"));
        yield* laptop.settled;
        const shown = yield* countsCard(laptop);
        // The student had written it down, and types it on a new phone.
        const typed = yield* opensElsewhere("vic", 3, card);

        expect({ shown, typed, after: yield* countsCard(laptop) }).toEqual({
          shown: false,
          typed: opened,
          after: true,
        });
      }),
    );

    // The second time the server knows no waiting card by this code any more, which reads like a card
    // another one replaced. The same goes for a device that typed the code a moment earlier.
    it.effect("stays the student's when their word reaches the server twice", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("ada");

        const phone = yield* started(
          "ada",
          yield* signedIn("ada", 5, {
            network: (body) => (body.includes("Keys.confirmCard") ? "delivers twice" : "delivers"),
          }),
        );

        yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeysTesting.cardSaved);

        expect({ says: yield* cardStep(phone), counts: yield* countsCard(phone) }).toEqual({
          says: "nothing",
          counts: true,
        });
      }),
    );

    // The answer to "Notfallkarte erstellen" was lost, and the student pressed again: both wait on the
    // server until one is confirmed (ADR 0055).
    it.effect("is another one when the student asks again after a lost answer", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student("bea");
        const lost = MutableRef.make(false);

        const phone = yield* started(
          "bea",
          yield* signedIn("bea", 5, {
            network: (body) =>
              body.includes("Keys.newCard") && !MutableRef.getAndSet(lost, true)
                ? "loses the answer"
                : "delivers",
          }),
        );

        const first = yield* phone.run(outcome(NotebookKeys.replaceCard));
        const again = yield* phone.run(NotebookKeys.replaceCard);

        const cards = yield* sql`
          select 1 from key_wrapper where account_id = 'bea' and kind = ${Wrapper.kindByte.code}
        `;

        expect({
          first,
          cards: cards.length,
          again: yield* opensElsewhere("bea", 3, again),
        }).toEqual({
          first: "offline",
          cards: 2,
          again: opened,
        });
      }),
    );

    // Two slips from one device: the older one counts once typed somewhere, so the page has to name
    // the code to throw away. "Heb die neue auf" kept the wrong one.
    it.effect("is the one to throw away once the student typed an older one elsewhere", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("ilka");
        const phone = yield* started("ilka", yield* signedIn("ilka", 5));
        const older = yield* phone.run(NotebookKeys.replaceCard);
        const newer = yield* phone.run(NotebookKeys.replaceCard);
        const typed = yield* opensElsewhere("ilka", 3, older);
        // No press yet: the page says so once the device has the renewed key and asked the server.
        yield* phone.settled;
        yield* phone.run(NotebookKeys.settle);
        const says = yield* cardStep(phone);
        // The student hasn't read it yet, and signs in with the card that counts.
        yield* signsInWith(phone, yield* KeyStoreTesting.signedIn("ilka", 0), older);
        const named = Option.getOrThrow(yield* phone.run(NotebookKeys.pendingCard));

        expect({
          typed,
          says,
          still: yield* cardStep(phone),
          names: Redacted.value(named.text) === Redacted.value(newer.text),
          older: yield* opensElsewhere("ilka", 2, older),
          newer: yield* opensElsewhere("ilka", 1, newer),
        }).toEqual({
          typed: opened,
          says: "replaced",
          still: "replaced",
          names: true,
          older: opened,
          newer: closed,
        });
      }),
    );

    // "Kurz bestätigen" on the way to the press took the code of the older slip. The new card was gone
    // without a word, and then it stayed and retired the older one without a word at the press.
    it.effect("is the one to throw away also when the student typed the older one here", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student("ilva");
        yield* sql`update auth_user set email = ${WithoutAddress.placeholder()} where id = 'ilva'`;
        const phone = yield* started("ilva", yield* signedIn("ilva", 5));
        const older = yield* phone.run(NotebookKeys.replaceCard);
        const newer = yield* phone.run(NotebookKeys.replaceCard);
        yield* signsInWith(phone, yield* KeyStoreTesting.signedIn("ilva", 0), older);

        expect({
          says: yield* cardStep(phone),
          newer: yield* opensElsewhere("ilva", 2, newer),
          older: yield* opensElsewhere("ilva", 1, older),
        }).toEqual({ says: "replaced", newer: closed, older: opened });
      }),
    );

    // The login of a card that never reached the notebook still signs in, so the server stages the next
    // card. A press confirmed it all the same, and the first slip was no way in any more.
    it.effect.each([
      { account: "ivo", made: "in the first start" },
      { account: "ines", made: "without a connection" },
    ])(
      "that takes over a sign-in is typed back, also where no other card opens the notebook, made $made",
      ({ account, made }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* AppServerTesting.student(account);

          const first = Redacted.value(
            yield* NotebookKeys.cardLogin((yield* RecoveryCode.generate).bytes),
          );

          yield* sql.withTransaction(CardLogins.add(account, yield* CardLogins.digest(first)));
          const phone = yield* started(account, yield* onAndOff(account, 5));
          const code = (yield* RecoveryCode.generate).bytes;
          yield* phone.offline(made === "without a connection");

          if (made === "without a connection") {
            yield* phone.run(NotebookKeys.holdCard({ code, endsAtSaved: true, unsaved: true }));
          } else yield* phone.run(NotebookKeys.firstCard);

          const slip = Option.getOrThrow(yield* phone.run(NotebookKeys.pendingCard));
          yield* phone.run(NotebookKeysTesting.cardSaved);
          yield* phone.offline(false);
          yield* phone.run(NotebookKeys.settle);

          const signIn = Effect.gen(function* () {
            const login = Redacted.value(yield* phone.run(NotebookKeys.cardLogin(slip.code)));

            return {
              first: Option.isSome(yield* CardLogins.owner(first)),
              new: Option.isSome(yield* CardLogins.owner(login)),
            };
          });

          const pressed = yield* signIn;
          const { readBack } = yield* phone.run(LateCard.again);
          yield* phone.run(slip.text.pipe(Redacted.value, NotebookKeys.confirmCard, outcome));

          expect({
            pressed,
            readBack,
            typed: yield* signIn,
            counts: yield* countsCard(phone),
            opens: yield* opensElsewhere(account, 2, slip),
          }).toEqual({
            pressed: { first: true, new: false },
            readBack: true,
            typed: { first: false, new: true },
            counts: true,
            opens: opened,
          });
        }),
    );

    // The device forgot the card that waited, whose slip the student has, and said nothing.
    it.effect.each([
      { account: "nele", other: "is newer" },
      { account: "ossi", other: "was confirmed only offline" },
    ] as const)(
      "isn't forgotten when the student signs in with one that $other",
      ({ account, other }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* AppServerTesting.student(account);
          yield* sql`update auth_user set email = ${WithoutAddress.placeholder()} where id = ${account}`;
          const phone = yield* started(account, yield* onAndOff(account, 5));

          const cards = yield* other === "is newer"
            ? Effect.gen(function* () {
                const waits = yield* phone.run(NotebookKeys.replaceCard);
                const tablet = yield* signedIn(account, 1);
                yield* tablet.run(withPasskey(account));
                yield* tablet.settled;
                const typed = yield* tablet.run(NotebookKeys.replaceCard);
                yield* tablet.run(NotebookKeysTesting.cardSaved);

                return { waits, typed };
              })
            : Effect.gen(function* () {
                const typed = yield* signsUpByCard(account, phone);
                yield* phone.offline(true);
                yield* phone.run(NotebookKeysTesting.cardSaved);
                yield* phone.offline(false);

                return { typed, waits: yield* phone.run(NotebookKeys.replaceCard) };
              });

          yield* signsInWith(phone, yield* KeyStoreTesting.signedIn(account, 0), cards.typed);

          // Sign-ins too old for a typed card to count, which would retire the other one.
          expect({
            says: yield* cardStep(phone),
            waiting: yield* opensElsewhere(account, 60, cards.waits),
            typed: yield* opensElsewhere(account, 61, cards.typed),
          }).toEqual({ says: "replaced", waiting: closed, typed: opened });
        }),
    );

    // Unconfirmed often means on paper: the student wrote the code down and closed the app.
    it.effect(
      "leaves one the student only wrote down opening, though its own answer got lost",
      () =>
        Effect.gen(function* () {
          yield* AppServerTesting.student("carl");
          const loses = MutableRef.make(false);

          const phone = yield* started(
            "carl",
            yield* signedIn("carl", 5, {
              network: (body) =>
                body.includes("Keys.newCard") && MutableRef.get(loses)
                  ? "loses the answer"
                  : "delivers",
            }),
          );

          const onPaper = yield* phone.run(NotebookKeys.firstCard);
          MutableRef.set(loses, true);
          const next = yield* phone.run(outcome(NotebookKeys.replaceCard));

          expect({ next, onPaper: yield* opensElsewhere("carl", 3, onPaper) }).toEqual({
            next: "offline",
            onPaper: opened,
          });
        }),
    );

    // The card opened nothing under the renewed key, as the server had never seen it, and the page
    // called it a dead one.
    it.effect.each([
      { account: "moa", renewed: "here", word: "before" },
      { account: "nils", renewed: "here", word: "after" },
      { account: "olli", renewed: "elsewhere", word: "before" },
      { account: "pelle", renewed: "elsewhere", word: "after" },
    ])(
      "the server never got goes out once the key is renewed $renewed, $word the student's word",
      ({ account, renewed, word }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* AppServerTesting.student(account);
          const phone = yield* started(account, yield* onAndOff(account, 1));
          const laptop = yield* signedIn(account, 0);
          yield* laptop.run(withPasskey(account));
          yield* laptop.settled;
          yield* phone.offline(true);
          const card = yield* signsUpByCard(account, phone);

          if (word === "after") yield* phone.run(NotebookKeysTesting.cardSaved);

          yield* sql`insert into key_renewal (account_id) values (${account})`;

          if (renewed === "elsewhere") yield* laptop.settled;

          yield* phone.offline(false);
          yield* phone.run(NotebookKeys.settle);
          const says = yield* cardStep(phone);
          yield* phone.settled;
          yield* phone.run(NotebookKeys.settle);

          expect({ says, card: yield* opensElsewhere(account, 3, card) }).toEqual({
            says: word === "before" ? "the code" : "nothing",
            card: opened,
          });
        }),
    );

    // The student said offline that they have the card, and another device made the first key meanwhile.
    // The locked phone took "opens nothing here" for the server's word, and forgot a card nobody else
    // had: the slip never opened the notebook.
    it.effect.each([
      { account: "wanda", meanwhile: "nothing else happened" },
      { account: "wido", meanwhile: "the app restarted" },
      // The next round found the card on the server, and the old press ended the tablet's.
      { account: "willa", meanwhile: "the answer about it got lost" },
    ])("a locked device can't open the notebook with stays there while $meanwhile", (row) =>
      Effect.gen(function* () {
        const { account, meanwhile } = row;
        yield* AppServerTesting.student(account);
        const offline = MutableRef.make(true);
        const fetched = MutableRef.make(0);
        const loses = MutableRef.make(meanwhile === "the answer about it got lost");

        const network = (body: string) => {
          if (MutableRef.get(offline)) return "loses the call" as const;

          if (body.includes("Keys.fetchSeals")) MutableRef.update(fetched, (count) => count + 1);

          if (body.includes("Keys.newCard") && MutableRef.getAndSet(loses, false)) {
            return "loses the answer" as const;
          }

          return "delivers" as const;
        };

        const first = yield* signedIn(account, 1, { network });
        const code = (yield* RecoveryCode.generate).bytes;
        yield* first.run(NotebookKeys.takeCard({ code, endsAtSaved: true, unsaved: true }));
        yield* first.run(NotebookKeysTesting.cardSaved);
        const tablet = yield* signedIn(account, 0);
        yield* tablet.run(NotebookKeys.settle);
        yield* tablet.settled;
        const own = yield* tablet.run(NotebookKeys.replaceCard);
        yield* tablet.run(NotebookKeysTesting.cardSaved);
        MutableRef.set(offline, false);
        const restarts = meanwhile === "the app restarted";

        const phone = restarts
          ? yield* signedIn(account, 2, { keychain: yield* first.run(Keychain.Store), network })
          : first;

        // Several looks, as the app starts more than once a day.
        for (let look = 0; look < 3; look += 1) yield* phone.run(NotebookKeys.settle);
        const locked = (yield* phone.run(NotebookKeys.settle)).status._tag;
        const asked = MutableRef.get(fetched);
        yield* phone.run(NotebookKeys.unlockWithCode(Redacted.value(own.text)));
        yield* phone.run(NotebookKeys.settle);
        yield* phone.run(NotebookKeys.settle);

        expect({
          locked,
          asked,
          step: yield* cardStep(phone),
          // The tablet's slip is the newer one, and stays until the student confirms this one again.
          late: Option.exists(yield* phone.run(NotebookKeys.pendingCard), (card) => card.late),
          newer: (yield* opensElsewhere(account, 4, own)).said,
          slip: (yield* opensElsewhere(account, 3, { text: RecoveryCode.text(code) })).said,
        }).toEqual({
          locked: "Locked",
          asked: 0,
          step: "nothing",
          late: true,
          newer: "done",
          slip: "done",
        });
      }),
    );

    // Without an address every card signs in, so the server only stages a second one. A press took over
    // the sign-in with it, though such a card counts only once it is typed back (ADR 0035).
    it.effect.each([
      { account: "xandra", unlocks: "on the unlock page" },
      { account: "xaver", unlocks: "by a sign-in with it" },
    ])(
      "a locked device kept takes over the sign-in only once it is typed back, where the other card unlocks $unlocks",
      ({ account, unlocks }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* AppServerTesting.student(account);
          yield* sql`update auth_user set email = ${WithoutAddress.placeholder()} where id = ${account}`;
          const phone = yield* onAndOff(account, 1);
          yield* phone.offline(true);
          const code = (yield* RecoveryCode.generate).bytes;
          const slip = { text: RecoveryCode.text(code) };
          yield* phone.run(NotebookKeys.takeCard({ code, endsAtSaved: true, unsaved: true }));
          yield* phone.run(NotebookKeysTesting.cardSaved);
          const tablet = yield* signedIn(account, 0);
          yield* tablet.run(NotebookKeys.settle);
          yield* tablet.settled;
          const own = yield* tablet.run(NotebookKeys.replaceCard);
          yield* tablet.run(NotebookKeysTesting.cardSaved);
          yield* phone.offline(false);

          if (unlocks === "on the unlock page") {
            yield* phone.run(NotebookKeys.unlockWithCode(Redacted.value(own.text)));
            yield* phone.run(NotebookKeys.settle);
          } else yield* signsInWith(phone, yield* KeyStoreTesting.signedIn(account, 5), own);

          const stands = Effect.gen(function* () {
            const login = yield* phone.run(NotebookKeys.cardLogin(code));

            return {
              late: Option.exists(yield* phone.run(NotebookKeys.pendingCard), (card) => card.late),
              signsIn: Option.isSome(yield* CardLogins.owner(Redacted.value(login))),
            };
          });

          const unlocked = yield* stands;
          const asks = (yield* phone.run(LateCard.again)).readBack ? "the read-back" : "a press";
          yield* phone.run(NotebookKeysTesting.cardSaved);
          const pressed = yield* stands;
          // "Kurz bestätigen" with the card that counts, before the read-back.
          yield* signsInWith(phone, yield* KeyStoreTesting.signedIn(account, 6), own);
          const confirmed = yield* stands;
          const newer = (yield* opensElsewhere(account, 3, own)).said;
          yield* phone.run(NotebookKeys.confirmCard(Redacted.value(slip.text)));

          expect({
            unlocked,
            asks,
            pressed,
            confirmed,
            newer,
            typed: yield* stands,
            slip: (yield* opensElsewhere(account, 4, slip)).said,
            after: (yield* opensElsewhere(account, 2, own)).said,
          }).toEqual({
            unlocked: { late: true, signsIn: false },
            asks: "the read-back",
            pressed: { late: true, signsIn: false },
            confirmed: { late: true, signsIn: false },
            newer: "done",
            typed: { late: false, signsIn: true },
            slip: "done",
            after: "no-match",
          });
        }),
    );

    // Two rules meet: a locked device keeps its card, and a word ends with the sign-in it was given in.
    it.effect.each([
      { account: "yola", signsIn: "after the session ended", late: true },
      { account: "yves", signsIn: "to confirm another step", late: true },
      { account: "yuna", signsIn: "not at all", late: false },
    ] as const)(
      "a locked device kept opens the notebook, whether or not it counts, where the student signed in $signsIn",
      ({ account, signsIn, late }) =>
        Effect.gen(function* () {
          yield* AppServerTesting.student(account);
          const phone = yield* onAndOff(account, 1);
          yield* phone.offline(true);
          const code = (yield* RecoveryCode.generate).bytes;
          const slip = { text: RecoveryCode.text(code) };
          yield* phone.run(NotebookKeys.takeCard({ code, endsAtSaved: true, unsaved: true }));
          yield* phone.run(NotebookKeysTesting.cardSaved);
          // Another device makes the notebook's first key, and no card counts yet.
          yield* started(account, yield* signedIn(account, 0));
          yield* phone.offline(false);

          if (signsIn !== "not at all") {
            const next = yield* KeyStoreTesting.signedIn(account, 2);
            yield* signsIn === "after the session ended"
              ? phone.signInAgain(next)
              : phone.confirm(next);
          }

          const look = Effect.gen(function* () {
            const held = yield* phone.run(NotebookKeys.pendingCard);

            return {
              held: Option.isSome(held),
              late: Option.exists(held, (card) => card.late),
              counts: yield* phone.run(
                NotebookKeys.summary.pipe(
                  Effect.map(NotebookKeys.holdsCard),
                  Effect.catchIf(isProblem, ({ reason }) => Effect.succeed(reason)),
                ),
              ),
            };
          });

          yield* phone.run(NotebookKeys.settle);
          const locked = yield* look;
          yield* phone.run(withPasskey(account));
          yield* phone.settled;
          const open = yield* look;
          const opens = (yield* opensElsewhere(account, 3, slip)).said;
          yield* phone.run(outcome(NotebookKeysTesting.cardSaved));

          expect({ locked, open, opens, pressed: yield* look }).toEqual({
            locked: { held: true, late, counts: "locked" },
            open: { held: late, late, counts: !late },
            opens: "done",
            pressed: { held: false, late: false, counts: true },
          });
        }),
    );

    it.effect("a locked device kept is a dead one once the server says so", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("wera");
        const phone = yield* onAndOff("wera", 1);
        yield* phone.offline(true);
        const card = yield* signsUpByCard("wera", phone);
        yield* phone.run(NotebookKeysTesting.cardSaved);
        const tablet = yield* signedIn("wera", 0);
        const code = yield* tablet.run(NotebookKeys.typedCard(Redacted.value(card.text)));
        yield* tablet.run(NotebookKeys.takeCard({ code, endsAtSaved: false, unsaved: false }));
        yield* tablet.settled;
        const next = yield* tablet.run(NotebookKeys.replaceCard);
        yield* tablet.run(NotebookKeys.confirmCard(Redacted.value(next.text)));
        yield* tablet.settled;
        // The new card signs in from now on, which signed the phone out.
        yield* phone.signInAgain(yield* KeyStoreTesting.signedIn("wera", 2));
        yield* phone.offline(false);
        yield* phone.run(NotebookKeys.settle);
        const before = yield* cardStep(phone);
        yield* phone.run(NotebookKeys.unlockWithCode(Redacted.value(next.text)));
        yield* phone.run(NotebookKeys.settle);

        expect({
          before,
          after: yield* cardStep(phone),
          slip: yield* opensElsewhere("wera", 3, card),
        }).toEqual({ before: "nothing", after: "replaced", slip: closed });
      }),
    );

    // The other side of it: here the server says that it retired the card.
    it.effect.each([
      { account: "quin", word: "before" },
      { account: "rike", word: "after" },
    ])(
      "still waiting to go out is a dead one once the server says so, $word the student's word",
      ({ account, word }) =>
        Effect.gen(function* () {
          yield* AppServerTesting.student(account);
          const loses = MutableRef.make(false);

          const phone = yield* started(
            account,
            yield* signedIn(account, 1, {
              network: (body) =>
                MutableRef.get(loses) && /Keys\.(newCard|confirmCard)/u.test(body)
                  ? "loses the answer"
                  : "delivers",
            }),
          );

          const laptop = yield* signedIn(account, 0);
          yield* laptop.run(withPasskey(account));
          yield* laptop.settled;
          MutableRef.set(loses, true);
          const card = yield* signsUpByCard(account, phone);
          const next = yield* laptop.run(NotebookKeys.replaceCard);
          yield* laptop.run(NotebookKeysTesting.cardSaved);
          yield* laptop.settled;

          if (word === "after") yield* phone.run(NotebookKeysTesting.cardSaved);

          MutableRef.set(loses, false);
          yield* phone.settled;
          yield* phone.run(NotebookKeys.settle);

          expect({
            says: yield* cardStep(phone),
            card: yield* opensElsewhere(account, 3, card),
            next: yield* opensElsewhere(account, 2, next),
          }).toEqual({ says: "replaced", card: closed, next: opened });
        }),
    );

    // The student left the new code without a press. A card that counts by now, as they typed it
    // elsewhere, is the one they want replaced; one they removed is gone; and one from before a
    // password reset may be known to whoever the reset was against.
    it.effect.each([
      { account: "enya", since: "typed elsewhere" },
      { account: "erna", since: "removed" },
      { account: "ella", since: "left before a password reset" },
    ])("is a new one after the last was $since", ({ account, since }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student(account);
        const phone = yield* started(account, yield* signedIn(account, 5));
        const last = yield* phone.run(NotebookKeys.replaceCard);

        if (since === "typed elsewhere") yield* opensElsewhere(account, 3, last);
        else if (since === "removed") {
          yield* sql.withTransaction(KeyStore.retireCards(account, "unconfirmed"));
        } else {
          yield* resetsPassword(account);
          yield* phone.signInAgain(yield* KeyStoreTesting.signedIn(account, 0));
          const own = `${account}-cred-own`;
          yield* phone.run(NotebookKeys.afterConfirmation(own, Option.some(output)));
        }

        yield* phone.run(NotebookKeys.settle);
        const next = yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeysTesting.cardSaved);

        expect({
          another: Redacted.value(next.text) !== Redacted.value(last.text),
          next: yield* opensElsewhere(account, 4, next),
          last: yield* opensElsewhere(account, 2, last),
        }).toEqual({ another: true, next: opened, last: closed });
      }),
    );

    // A staged card shows in no list and moves along with "Kurz bestätigen", so a code somebody read
    // over the student's shoulder came back as the new one.
    it.effect("that takes over the sign-in is another one after the last was left", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("jule");
        const phone = yield* started("jule", yield* signedIn("jule", 5));
        const first = yield* phone.run(NotebookKeys.replaceCardToSignIn);
        yield* phone.run(NotebookKeys.confirmCard(Redacted.value(first.text)));
        yield* phone.settled;
        const last = yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.confirm(yield* KeyStoreTesting.signedIn("jule", 0));
        yield* phone.run(withPasskey("jule"));
        yield* phone.settled;
        const next = yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeys.confirmCard(Redacted.value(next.text)));
        yield* phone.settled;

        const leads = Effect.fnUntraced(function* (minutes: number, card: NotebookKeys.NewCard) {
          const code = yield* phone.run(NotebookKeys.typedCard(Redacted.value(card.text)));
          const login = yield* phone.run(NotebookKeys.cardLogin(code));

          return {
            signsIn: Option.isSome(yield* CardLogins.owner(Redacted.value(login))),
            opens: yield* opensElsewhere("jule", minutes, card),
          };
        });

        expect({
          readBack: last.readBack,
          another: Redacted.value(next.text) !== Redacted.value(last.text),
          next: yield* leads(3, next),
          last: yield* leads(2, last),
        }).toEqual({
          readBack: true,
          another: true,
          next: { signsIn: true, opens: opened },
          last: { signsIn: false, opens: closed },
        });
      }),
    );

    // The laptop's card retired the phone's, which also made a renewal due. The phone meets both.
    it.effect("comes at once where another device's card replaced the last one", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("fee");
        const phone = yield* started("fee", yield* signedIn("fee", 5));
        const laptop = yield* signedIn("fee", 0);
        yield* laptop.run(withPasskey("fee"));
        yield* laptop.settled;
        yield* phone.settled;
        yield* laptop.run(NotebookKeys.replaceCard);
        yield* laptop.run(NotebookKeysTesting.cardSaved);
        yield* laptop.settled;
        yield* phone.settled;
        yield* phone.run(NotebookKeys.replaceCard);
        yield* laptop.run(NotebookKeys.replaceCard);
        yield* laptop.run(NotebookKeysTesting.cardSaved);

        expect(yield* phone.run(outcome(NotebookKeys.replaceCard))).toBe("done");
      }),
    );

    // The device stays online, so nothing would start its key status again.
    it.effect("whose press met a busy server counts with the next round of the key upkeep", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("cleo");
        const busy = MutableRef.make(true);

        const phone = yield* started(
          "cleo",
          yield* signedIn("cleo", 5, {
            network: (body) =>
              body.includes("Keys.confirmCard") && MutableRef.get(busy)
                ? "loses the call"
                : "delivers",
          }),
        );

        yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeysTesting.cardSaved);
        const goesOn = yield* phone.run(NotebookKeys.upkeep(() => Effect.void));
        const before = yield* countsCard(phone);
        MutableRef.set(busy, false);
        const more = yield* phone.run(NotebookKeys.upkeep(() => Effect.void));

        expect({ goesOn, before, more, after: yield* countsCard(phone) }).toEqual({
          goesOn: true,
          before: false,
          more: false,
          after: true,
        });
      }),
    );

    // A password reset elsewhere ended the session that made the card, and the new one is no longer
    // fresh when the student presses.
    // The older card retires with the word, so that takes a fresh sign-in and the code in view.
    it.effect.each([
      { account: "dora", press: "comes" },
      { account: "enno", press: "found no connection and arrives" },
    ] as const)(
      "whose press $press too late counts with another press after a fresh sign-in",
      ({ account, press }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* AppServerTesting.student(account);
          const phone = yield* started(account, yield* onAndOff(account, 5));
          yield* phone.run(NotebookKeys.replaceCard);
          yield* sql`delete from auth_session where id = ${`${account}-5`}`;
          yield* phone.signInAgain(yield* KeyStoreTesting.signedIn(account, 60));
          yield* phone.settled;
          yield* phone.offline(press !== "comes");
          yield* phone.run(NotebookKeysTesting.cardSaved);
          yield* phone.offline(false);

          const look = Effect.gen(function* () {
            yield* phone.settled;
            const held = yield* phone.run(NotebookKeys.pendingCard);

            return {
              late: Option.exists(held, (card) => card.late),
              counts: yield* countsCard(phone),
              step: yield* cardStep(phone),
            };
          });

          const late = yield* look;
          yield* phone.signInAgain(yield* KeyStoreTesting.signedIn(account, 0));
          const signedInAgain = yield* look;
          yield* phone.run(NotebookKeysTesting.cardSaved);

          expect({ late, signedInAgain, pressed: yield* look }).toEqual({
            late: { late: true, counts: false, step: "nothing" },
            signedInAgain: { late: true, counts: false, step: "nothing" },
            pressed: { late: false, counts: true, step: "nothing" },
          });
        }),
    );

    it.effect.each([
      { account: "gero", signsIn: "after the session ended" },
      { account: "hugo", signsIn: "to confirm another step" },
    ] as const)(
      "whose press waits for a connection counts with another press once the student signed in $signsIn",
      ({ account, signsIn }) =>
        Effect.gen(function* () {
          yield* AppServerTesting.student(account);
          const phone = yield* started(account, yield* onAndOff(account, 5));
          const old = yield* phone.run(NotebookKeys.replaceCard);
          yield* phone.run(NotebookKeysTesting.cardSaved);
          yield* phone.run(NotebookKeys.replaceCard);
          yield* phone.offline(true);
          yield* phone.run(NotebookKeysTesting.cardSaved);
          yield* phone.offline(false);
          const next = yield* KeyStoreTesting.signedIn(account, 0);

          yield* signsIn === "after the session ended"
            ? phone.signInAgain(next)
            : phone.confirm(next);

          yield* phone.settled;
          const held = yield* phone.run(NotebookKeys.pendingCard);

          expect({
            late: Option.exists(held, (card) => card.late),
            old: yield* opensElsewhere(account, 3, old),
          }).toEqual({ late: true, old: opened });
        }),
    );

    it.effect("whose press came too late is done once another device confirmed the card", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student("ina");
        const phone = yield* started("ina", yield* signedIn("ina", 5));
        const card = yield* phone.run(NotebookKeys.replaceCard);
        yield* sql`
          update auth_session set "createdAt" = now() - interval '1 hour' where "userId" = 'ina'
        `;
        yield* phone.run(NotebookKeysTesting.cardSaved);
        const laptop = yield* signedIn("ina", 0);
        yield* laptop.run(NotebookKeys.unlockWithCode(Redacted.value(card.text)));
        yield* phone.settled;

        expect({
          held: Option.isSome(yield* phone.run(NotebookKeys.pendingCard)),
          counts: yield* countsCard(phone),
        }).toEqual({ held: false, counts: true });
      }),
    );

    // For a day after a reset only the passkey makes a fresh sign-in.
    it.effect("whose press came too late shows its code again only after a fresh sign-in", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student("jan");
        const phone = yield* started("jan", yield* signedIn("jan", 5));
        const card = yield* phone.run(NotebookKeys.replaceCard);
        yield* sql`
          update auth_session set "createdAt" = now() - interval '1 hour' where "userId" = 'jan'
        `;
        yield* phone.run(NotebookKeysTesting.cardSaved);
        yield* sql`update auth_user set "passwordResetAt" = now() where id = 'jan'`;

        const shows = phone.run(
          LateCard.again.pipe(
            Effect.map(({ text }) => Redacted.value(text)),
            Effect.catchIf(isProblem, ({ reason }) => Effect.succeed(reason)),
          ),
        );

        const old = yield* shows;
        yield* phone.confirm(yield* KeyStoreTesting.signsIn("jan", "again", "password"));
        const password = yield* shows;
        yield* phone.confirm(yield* KeyStoreTesting.signsIn("jan", "passkey", "passkey"));

        expect({ old, password, passkey: yield* shows }).toEqual({
          old: "not-fresh",
          password: "not-fresh",
          passkey: Redacted.value(card.text),
        });
      }),
    );

    it.effect("whose press came too late is the one to throw away once it is removed", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student("fritz");
        const phone = yield* started("fritz", yield* signedIn("fritz", 5));
        yield* phone.run(NotebookKeys.replaceCard);
        yield* sql`
          update auth_session set "createdAt" = now() - interval '1 hour' where "userId" = 'fritz'
        `;
        yield* phone.run(NotebookKeysTesting.cardSaved);
        const laptop = yield* signedIn("fritz", 0);
        yield* laptop.run(withPasskey("fritz"));
        yield* laptop.run(
          Effect.gen(function* () {
            const ways = yield* WaysInServer.Service;
            const { keys } = yield* ways.list;

            const cards = keys.wrappers
              .filter(({ statement }) => statement.kind === Wrapper.kindByte.code)
              .map(({ statement }) => statement.id);

            yield* NotebookKeys.removeRenewing(keys, new Set(cards), (rotation) =>
              ways.removeRenewing(
                { sessions: [], passkeys: [], card: false, unconfirmed: true },
                rotation,
              ),
            );
          }),
        );
        yield* laptop.settled;
        yield* phone.settled;
        const held = yield* phone.run(NotebookKeys.pendingCard);

        expect({
          late: Option.exists(held, (card) => card.late),
          step: yield* cardStep(phone),
        }).toEqual({ late: false, step: "replaced" });
      }),
    );

    // S3: each device counted the other as a way back, so both signed out without a word. The other
    // one may also be an installation that is long gone.
    it.effect("is offered at sign-out where only other devices open the notebook", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* AppServerTesting.student("zoe");
        const phone = yield* started("zoe", yield* signedIn("zoe", 5));
        const laptop = yield* signedIn("zoe", 0);
        yield* laptop.run(withPasskey("zoe"));
        yield* laptop.settled;

        const both = Effect.all(
          [phone.run(NotebookKeys.atSignOut), laptop.run(NotebookKeys.atSignOut)],
          { concurrency: 2 },
        );

        const withThePasskey = yield* both;
        // The student removed it.
        yield* sql`
          delete from key_wrapper where account_id = 'zoe' and kind = ${Wrapper.kindByte.prf}
        `;
        const devicesOnly = yield* both;
        // A code nobody confirmed is no way back either.
        yield* laptop.run(NotebookKeys.replaceCard);
        const waiting = yield* both;
        yield* laptop.run(NotebookKeysTesting.cardSaved);

        expect({ withThePasskey, devicesOnly, waiting, confirmed: yield* both }).toEqual({
          withThePasskey: ["kept", "kept"],
          devicesOnly: ["devices", "devices"],
          waiting: ["devices", "devices"],
          confirmed: ["kept", "kept"],
        });
      }),
    );

    // The trap: a student with one device, no passkey and a forgotten password. "Kurz bestätigen"
    // wanted the password, and "Passwort vergessen?" came only after signing out, which took the key.
    it.effect("can be made on the only device right after a password reset", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("yara");
        const phone = yield* signedIn("yara", 30);
        yield* written("yara", phone);
        const stale = yield* phone.run(outcome(NotebookKeys.replaceCard));

        yield* resetsPassword("yara");
        yield* phone.signInAgain(yield* KeyStoreTesting.signedIn("yara", 0));
        yield* phone.run(NotebookKeys.settle);

        const card = yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.run(NotebookKeysTesting.cardSaved);

        expect({
          stale,
          here: yield* phone.homework,
          elsewhere: yield* opensElsewhere("yara", 3, card),
        }).toEqual({ stale: "not-fresh", here: ["Seite 42"], elsewhere: opened });
      }),
    );

    it.effect("whose press found no connection lets the student go on, and counts later", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("wim");
        const phone = yield* started("wim", yield* onAndOff("wim", 5));
        const laptop = yield* signedIn("wim", 0);
        yield* laptop.run(withPasskey("wim"));
        yield* phone.run(NotebookKeys.firstCard);
        yield* phone.offline(true);
        yield* phone.run(NotebookKeysTesting.cardSaved);
        const offline = { step: yield* cardStep(phone), counts: yield* countsCard(laptop) };
        yield* phone.offline(false);
        yield* phone.run(NotebookKeys.settle);

        expect({
          offline,
          online: { step: yield* cardStep(phone), counts: yield* countsCard(laptop) },
          kept: Option.isSome(yield* phone.run(NotebookKeys.pendingCard)),
        }).toEqual({
          offline: { step: "nothing", counts: false },
          online: { step: "nothing", counts: true },
          kept: false,
        });
      }),
    );

    it.effect(
      "whose press came too late says so once the device is back, until the student read it",
      () =>
        Effect.gen(function* () {
          yield* AppServerTesting.student("xenia");
          const phone = yield* started("xenia", yield* onAndOff("xenia", 5));
          const laptop = yield* signedIn("xenia", 0);
          yield* laptop.run(withPasskey("xenia"));
          yield* laptop.settled;
          const late = yield* phone.run(NotebookKeys.replaceCard);
          yield* phone.offline(true);
          yield* phone.run(NotebookKeysTesting.cardSaved);
          yield* laptop.run(NotebookKeys.replaceCard);
          yield* laptop.run(NotebookKeysTesting.cardSaved);
          yield* phone.offline(false);
          yield* phone.run(NotebookKeys.settle);
          // A restart changes nothing about it.
          yield* phone.run(NotebookKeys.settle);
          const says = yield* cardStep(phone);
          const held = Option.getOrThrow(yield* phone.run(NotebookKeys.pendingCard));
          yield* phone.run(NotebookKeys.leaveCard(held.code));

          expect({
            says,
            late: yield* opensElsewhere("xenia", 3, late),
            left: yield* cardStep(phone),
          }).toEqual({ says: "replaced", late: closed, left: "nothing" });
        }),
    );

    // A second device signs in with the student's passkey, which opens no notebook, and makes the first
    // key. The first device's card then opens nothing until its notebook is open.
    it.effect("of a sign-up whose first key came second waits, and counts after unlocking", () =>
      Effect.gen(function* () {
        const seen = yield* Effect.forEach(
          [
            { account: "ulla", call: "Keys.state", does: "loses the call" },
            { account: "umut", call: "Keys.init", does: "loses the call" },
            { account: "urs", call: "Keys.init", does: "loses the answer" },
          ] as const,
          ({ account, call, does }) =>
            Effect.gen(function* () {
              yield* AppServerTesting.student(account);
              const cut = MutableRef.make(true);

              const phone = yield* signedIn(account, 1, {
                network: (body) => (MutableRef.get(cut) && body.includes(call) ? does : "delivers"),
              });

              const code = (yield* RecoveryCode.generate).bytes;
              const card = { code, endsAtSaved: true, unsaved: true };
              yield* phone.run(NotebookKeys.takeCard(card));
              const tablet = yield* signedIn(account, 0);
              const second = (yield* tablet.run(NotebookKeys.settle)).status._tag;
              yield* tablet.settled;
              MutableRef.set(cut, false);

              const back = (yield* phone.run(NotebookKeys.settle)).status._tag;
              const step = yield* cardStep(phone);

              if (back === "Locked") {
                const own = yield* tablet.run(NotebookKeys.replaceCard);
                yield* tablet.run(NotebookKeysTesting.cardSaved);
                yield* phone.run(NotebookKeys.unlockWithCode(Redacted.value(own.text)));
              }

              yield* phone.run(NotebookKeys.settle);
              const waits = yield* cardStep(phone);
              yield* phone.run(NotebookKeysTesting.cardSaved);
              const { said } = yield* opensElsewhere(account, 2, { text: RecoveryCode.text(code) });

              return { second, back, step, waits, said };
            }),
          { concurrency: 1 },
        );

        const lost = { second: "Unlocked", back: "Locked", step: "the code" };
        const first = { second: "Locked", back: "Unlocked", step: "the code" };
        const counts = { waits: "the code", said: "done" };

        expect(seen).toEqual([
          { ...lost, ...counts },
          { ...lost, ...counts },
          { ...first, ...counts },
        ]);
      }),
    );

    it.effect("that signed up opens the notebook once another device's copy of it arrived", () =>
      Effect.gen(function* () {
        yield* AppServerTesting.student("vito");
        const phone = yield* onAndOff("vito", 1);
        yield* phone.offline(true);
        const card = yield* signsUpByCard("vito", phone);
        const holds = MutableRef.make(true);

        const tablet = yield* signedIn("vito", 0, {
          network: (body) =>
            MutableRef.get(holds) && body.includes("Keys.newCard") ? "loses the call" : "delivers",
        });

        const code = yield* tablet.run(NotebookKeys.typedCard(Redacted.value(card.text)));
        yield* tablet.run(NotebookKeys.takeCard({ code, endsAtSaved: false, unsaved: false }));
        yield* phone.offline(false);

        const before = [
          (yield* phone.run(NotebookKeys.settle)).status._tag,
          yield* cardStep(phone),
        ];

        MutableRef.set(holds, false);
        yield* tablet.run(NotebookKeys.settle);
        const after = [(yield* phone.run(NotebookKeys.settle)).status._tag, yield* cardStep(phone)];

        expect({ before, after, elsewhere: (yield* opensElsewhere("vito", 2, card)).said }).toEqual(
          {
            before: ["Locked", "the code"],
            after: ["Unlocked", "the code"],
            elsewhere: "done",
          },
        );
      }),
    );
  });
});

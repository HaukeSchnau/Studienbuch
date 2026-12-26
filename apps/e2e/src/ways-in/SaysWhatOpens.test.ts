import { describe, expect, layer } from "@effect/vitest";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { WaysIn } from "@stu/app/src/features/ways-in/WaysIn.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { Containment } from "@stu/server/src/account/Containment.ts";
import { KeyStore } from "@stu/server/src/keys/KeyStore.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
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

/**
 * The first device of an account with an address and a password, which signed in five minutes ago,
 * with one homework.
 */
const firstPhone = Effect.fnUntraced(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const notebook = yield* AppServerTesting.student(account);

  yield* sql`
    insert into auth_account (id, "accountId", "providerId", "userId", password)
    values (${`${account}-login`}, ${account}, 'credential', ${account}, 'hash')
  `;

  const phone = yield* signedIn(account, 5);
  yield* phone.run(NotebookKeys.settle);
  yield* phone.settled;

  yield* phone.write(
    yield* AppServerTesting.decodeHomework({
      notebook,
      id: "7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55",
      courseId: "MA23",
      title: "Seite 42",
      dueOn: "2027-01-11",
    }),
  );
  yield* phone.settled;

  return phone;
});

const output = Redacted.make(new Uint8Array(32).fill(7));

/** Adds the student's own passkey on `device`, which opens the notebook. */
const addPasskey = Effect.fnUntraced(function* (account: string, device: Device) {
  yield* AppServerTesting.passkeyRow(account, "own");
  yield* device.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-own`, output));
});

const withPasskey = (account: string) =>
  NotebookKeys.usePasskey(`${account}-cred-own`, Option.some(output));

const withCard = (card: NotebookKeys.NewCard) =>
  NotebookKeys.unlockWithCode(Redacted.value(card.text));

/** A Notfallkarte the student made on `device` and wrote down. */
const savedCard = (device: Device) =>
  Effect.tap(device.run(NotebookKeys.replaceCard), (card) =>
    device.run(NotebookKeys.cardSaved(card.text)),
  );

/** "Entfernen" on the passkey's or the card's row, as `WaysInState.remove` sends it. */
const remove = (device: Device, kind: "passkey" | "card") =>
  device.run(
    Effect.gen(function* () {
      yield* NotebookKeys.ownWrapperNow;
      const ways = yield* WaysInServer.Service;
      const list = yield* ways.list;
      const names = { here: "", bySession: () => Option.none() };
      const rows = WaysIn.rows(list, names, yield* DateTime.now);
      const row = kind === "card" ? Option.getOrThrow(rows.card) : rows.passkeys[0];

      if (row === undefined) return yield* Effect.die("nothing to remove");
      const { sessions, passkeys, card } = WaysIn.chosen(rows, new Set([row.key]));

      yield* NotebookKeys.removeRenewing(
        list.keys,
        WaysIn.dropped(list, rows, WaysIn.chosen(rows, new Set([row.key]))),
        (rotation) =>
          ways.removeRenewing({ sessions: [...sessions], passkeys: [...passkeys], card }, rotation),
      );
    }),
  );

/**
 * What "Abmelden" says on each of `devices`, and whether one of the ways in the student still has
 * opens the notebook on a new device. `kept` lets them sign out without a question.
 */
const compared = Effect.fnUntraced(function* (
  account: string,
  devices: ReadonlyArray<Device>,
  ways: ReadonlyArray<ReturnType<typeof withPasskey> | ReturnType<typeof withCard>>,
) {
  const says = yield* Effect.forEach(devices, (device) => device.run(NotebookKeys.atSignOut), {
    concurrency: 1,
  });

  const opened = yield* Effect.forEach(
    ways,
    (way, index) =>
      Effect.gen(function* () {
        const fresh = yield* signedIn(account, 7 + index);
        yield* fresh.run(Effect.ignore(way));
        yield* fresh.settled;

        return (yield* fresh.homework).includes("Seite 42");
      }),
    { concurrency: 1 },
  );

  return { says, opens: opened.includes(true) };
});

// "kept" is a promise: a student who signs out, or whose device is gone, still comes back. So it may
// stand only where a way in they have really opens the notebook on a new device.
describe.skipIf((Postgres18.socket ?? null) === null)("Signing out says what still opens", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    it.effect.each([
      { account: "mia", again: "password", says: "lost", opens: false },
      { account: "noa", again: "passkey", says: "kept", opens: true },
    ] as const)(
      "after an operator ended the sessions and the student signed in by $again",
      ({ account, again, says, opens }) =>
        Effect.gen(function* () {
          const phone = yield* firstPhone(account);
          yield* addPasskey(account, phone);
          yield* Containment.endSessions(account);
          yield* phone.signInAgain(yield* KeyStoreTesting.signedIn(account, 0));

          // Refused while the renewal is due, and kept for after it, as at a sign-in in the app.
          if (again === "passkey") yield* phone.run(Effect.ignore(withPasskey(account)));
          yield* phone.run(NotebookKeys.settle);
          yield* phone.settled;

          expect(yield* compared(account, [phone], [withPasskey(account)])).toEqual({
            says: [says],
            opens,
          });
        }),
    );

    // The laptop's renewal gives the passkey it just used a link of its own.
    it.effect("after an operator removed the lost phone that had made the passkey", () =>
      Effect.gen(function* () {
        const phone = yield* firstPhone("ria");
        yield* addPasskey("ria", phone);
        const laptop = yield* signedIn("ria", 0);
        yield* laptop.run(withPasskey("ria"));
        yield* laptop.settled;
        yield* Containment.removeDevices("ria", ["ria-5"]);
        yield* laptop.settled;

        expect(yield* compared("ria", [laptop], [withPasskey("ria")])).toEqual({
          says: ["kept"],
          opens: true,
        });
      }),
    );

    // The old installation counts as a device for 90 days, and nobody holds it any more.
    it.effect("after a reinstall, once the student removed their card", () =>
      Effect.gen(function* () {
        const old = yield* firstPhone("sam");
        const card = yield* savedCard(old);
        const again = yield* signedIn("sam", 0);
        yield* again.run(withCard(card));
        yield* again.settled;
        yield* remove(again, "card");
        yield* again.settled;

        expect(yield* compared("sam", [again], [withCard(card)])).toEqual({
          says: ["devices"],
          opens: false,
        });
      }),
    );

    it.effect("while the only card is one the student hasn't confirmed", () =>
      Effect.gen(function* () {
        const phone = yield* firstPhone("vic");
        yield* phone.run(NotebookKeys.replaceCard);
        yield* phone.settled;

        // They closed the app and have no code.
        expect(yield* compared("vic", [phone], [])).toEqual({ says: ["lost"], opens: false });
      }),
    );

    // Until the student used their passkey here, nothing they have opens the notebook elsewhere.
    it.effect.each([
      { account: "wim", again: "password", says: "lost", opens: false },
      { account: "xia", again: "passkey", says: "kept", opens: true },
    ] as const)(
      "after a password reset and a sign-in by $again",
      ({ account, again, says, opens }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const phone = yield* firstPhone(account);
          yield* addPasskey(account, phone);
          // What Better Auth and `onPasswordReset` do.
          yield* sql`delete from auth_session where "userId" = ${account}`;
          yield* KeyStore.authSteps.removed(account);
          yield* phone.signInAgain(yield* KeyStoreTesting.signedIn(account, 0));

          if (again === "passkey") yield* phone.run(Effect.ignore(withPasskey(account)));
          yield* phone.run(NotebookKeys.settle);
          yield* phone.settled;

          expect(yield* compared(account, [phone], [withPasskey(account)])).toEqual({
            says: [says],
            opens,
          });
        }),
    );

    it.effect("after a removal whose answer got lost", () =>
      Effect.gen(function* () {
        const phone = yield* firstPhone("zoe");
        const card = yield* savedCard(phone);

        const laptop = yield* signedIn("zoe", 0, {
          network: (body) => (body.includes("WaysIn.remove") ? "loses the answer" : "delivers"),
        });

        yield* laptop.run(withCard(card));
        yield* laptop.settled;
        yield* addPasskey("zoe", laptop);
        const removal = yield* Effect.exit(remove(laptop, "passkey"));
        yield* laptop.settled;

        expect({
          answered: removal._tag,
          ...(yield* compared("zoe", [laptop], [withPasskey("zoe"), withCard(card)])),
        }).toEqual({ answered: "Failure", says: ["kept"], opens: true });
      }),
    );

    it.effect("after two devices removed different ways in at the same moment", () =>
      Effect.gen(function* () {
        const phone = yield* firstPhone("abe");
        yield* addPasskey("abe", phone);
        const card = yield* savedCard(phone);
        const laptop = yield* signedIn("abe", 0);
        yield* laptop.run(withCard(card));
        yield* laptop.settled;

        yield* Effect.all(
          [Effect.exit(remove(phone, "card")), Effect.exit(remove(laptop, "passkey"))],
          { concurrency: 2 },
        );
        yield* phone.settled;
        yield* laptop.settled;

        // The server refused one of them, which had read the list before the other's removal.
        expect(
          yield* compared("abe", [phone, laptop], [withPasskey("abe"), withCard(card)]),
        ).toEqual({ says: ["kept", "kept"], opens: true });
      }),
    );
  });
});

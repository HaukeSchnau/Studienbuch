import { describe, expect, layer } from "@effect/vitest";
import { Accounts } from "@stu/api/Accounts";
import { KeyServer } from "@stu/app/src/features/keys/KeyServer.ts";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { NotebookKeysTesting } from "@stu/app/src/features/keys/NotebookKeysTesting.ts";
import { AddressRemoval } from "@stu/app/src/features/ways-in/AddressRemoval.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { WaysIn } from "@stu/server/src/account/WaysIn.ts";
import { Wrapper } from "@stu/e2ee";
import { AuthTesting } from "@stu/server/src/auth/AuthTesting.ts";
import { ImportTesting } from "@stu/server/src/import/ImportTesting.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { SyncClient } from "@stu/sync/client";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AppServerTesting } from "../device/AppServerTesting.ts";

const prf = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));

/** The student's own passkeys, by the id `AppServerTesting.passkeyRow` gives them. */
const outputs = { own: prf(7), second: prf(8) };

type Passkey = keyof typeof outputs;

/** "Mit Passkey" on a device that is signed in already, and why it opened nothing. */
const use = (account: string, which: Passkey) =>
  NotebookKeys.usePasskey(`${account}-cred-${which}`, Option.some(outputs[which])).pipe(
    Effect.as<NotebookKeys.Reason | "opened">("opened"),
    Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
  );

/**
 * The `count`th device of `account`, online, which signs in now with the password. `passkey` is
 * "Mit Passkey" there, which signs in anew with the passkey before its output goes to work.
 */
const signedIn = Effect.fnUntraced(function* (
  account: string,
  count: number,
  options: AppServerTesting.Options = {},
) {
  const device = yield* AppServerTesting.device(
    account,
    yield* KeyStoreTesting.signsIn(account, `${count}`),
    options,
  );

  yield* device.online;

  const passkey = Effect.fnUntraced(function* (which: Passkey) {
    const session = yield* KeyStoreTesting.signsIn(account, `${count}-${which}`, "passkey");
    yield* device.confirm(session);

    return yield* device.run(use(account, which));
  });

  return { ...device, passkey };
});

/** What the passkey does on another new device, and the homework it shows there. */
const onANewDevice = Effect.fnUntraced(function* (
  account: string,
  count: number,
  passkey: Passkey,
) {
  const device = yield* signedIn(account, count);
  const said = yield* device.passkey(passkey);

  if (said === "opened") yield* device.settled;

  return { said, homework: yield* device.homework };
});

const opened = { said: "opened", homework: ["Seite 42"] };

const oldPassword = "das-alte-passwort";

/** A phone with homework in the notebook, whose student has `passkeys` and signs in by password. */
const withPhone = Effect.fnUntraced(function* (account: string, passkeys: ReadonlyArray<Passkey>) {
  const sql = yield* SqlClient.SqlClient;
  const notebook = yield* AppServerTesting.student(account);
  const hash = yield* Effect.promise(() => AuthTesting.password.hash(oldPassword));
  yield* sql`
    insert into auth_account (id, "accountId", "providerId", "userId", password)
    values (${`${account}-password`}, ${account}, 'credential', ${account}, ${hash})
  `;

  const phone = yield* signedIn(account, 5);
  yield* phone.run(NotebookKeys.settle);
  yield* phone.settled;

  for (const passkey of passkeys) {
    yield* AppServerTesting.passkeyRow(account, passkey);
    yield* phone.run(
      NotebookKeys.addPasskeyWrapper(`${account}-cred-${passkey}`, outputs[passkey]),
    );
  }

  /** Homework for the student's notebook, for any device of theirs to write. */
  const homeworkOf = (id: string, title: string) =>
    AppServerTesting.decodeHomework({ notebook, id, courseId: "MA23", title, dueOn: "2027-01-11" });

  yield* phone.write(yield* homeworkOf("7f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55", "Seite 42"));
  yield* phone.settled;

  return { ...phone, homeworkOf };
});

/** A Notfallkarte made on `phone`, by its code. */
const cardFrom = (phone: Effect.Success<ReturnType<typeof withPhone>>) =>
  phone.run(
    NotebookKeys.replaceCard.pipe(
      Effect.andThen(NotebookKeys.pendingCard),
      Effect.map((card) => Redacted.value(Option.getOrThrow(card).text)),
    ),
  );

/** Removes `sessions`, or only renews the key, on a device where the notebook is open. */
const renewing = (sessions: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const ways = yield* WaysInServer.Service;
    const { keys } = yield* ways.list;

    yield* NotebookKeys.removeRenewing(keys, new Set(), (rotation) =>
      ways.removeRenewing({ sessions, passkeys: [], card: false }, rotation),
    );
  });

const post = Effect.fnUntraced(function* (
  path: string,
  body: Readonly<Record<string, string>>,
  token = "",
) {
  const request = HttpClientRequest.post(`${Accounts.path}${path}`).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClientRequest.bodyJsonUnsafe(body),
  );

  return yield* (yield* HttpClient.HttpClient).execute(request);
});

/** "Passwort vergessen?" with the code from the mail, which signs out every device. */
const resetPassword = Effect.fnUntraced(function* (account: string) {
  const email = `${account}@example.test`;
  yield* post("/email-otp/request-password-reset", { email });

  // The mail goes out after the answer. The notice about an earlier new password has no code.
  const code = /\b\d{6}\b/u;

  const { text } = yield* Queue.take(yield* AppServerTesting.Mailbox).pipe(
    Effect.repeat({ until: (mail) => mail.to === email && code.test(mail.text) }),
  );

  const otp = code.exec(text)?.[0] ?? "no code";
  const password = "ein-neues-passwort";
  const { status } = yield* post("/email-otp/reset-password", { email, otp, password });
  expect(status).toBe(200);
});

/** Moves the account's last reset to `hours` ago. */
const resetEarlier = Effect.fnUntraced(function* (account: string, hours: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    update auth_user set "passwordResetAt" = now() - make_interval(hours => ${hours})
    where id = ${account}
  `;
});

const ChangedPassword = Schema.Struct({ token: Schema.String });

/** Changes the password from `session`, which signs out every device, and answers the new token. */
const changePassword = Effect.fnUntraced(function* (session: string) {
  const answer = yield* post(
    "/change-password",
    { currentPassword: oldPassword, newPassword: "ein-neues-passwort" },
    yield* AppServerTesting.tokenOf(session),
  );

  return (yield* HttpClientResponse.schemaBodyJson(ChangedPassword)(answer)).token;
});

describe.skipIf((Postgres18.socket ?? null) === null)("After a new notebook key", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    it.effect("a device that removed a lost one and unlocks with the card gets the new key", () =>
      Effect.gen(function* () {
        const phone = yield* withPhone("cid", []);
        const laptop = yield* signedIn("cid", 0);
        yield* phone.confirm(yield* KeyStoreTesting.signsIn("cid", "phone"));

        const code = yield* cardFrom(phone);

        yield* laptop.run(
          Effect.flatMap(WaysInServer.Service, (ways) =>
            ways.remove({ sessions: ["cid-phone"], passkeys: [], card: false }),
          ),
        );
        yield* laptop.run(NotebookKeys.unlockWithCode(code));
        yield* laptop.run(Effect.flatMap(SyncClient.Service, (sync) => sync.refresh));
        yield* laptop.run(NotebookKeys.upkeep(() => Effect.void));

        const { renewal, wrappers } = yield* laptop.run(
          Effect.flatMap(KeyServer.Service, (server) => server.state),
        );

        expect({
          homework: yield* laptop.homework,
          renewal,
          kinds: wrappers.map(({ statement }) => statement.kind),
          own: wrappers.filter(({ own }) => own).length,
        }).toEqual({
          homework: ["Seite 42"],
          renewal: false,
          kinds: [Wrapper.kindByte.code, Wrapper.kindByte.device],
          own: 1,
        });
      }),
    );

    // The session a password change begins is a moment older than the renewal the change makes due.
    // Were it turned away like one from before, no device could renew for a student without a card.
    it.effect(
      "the device that changed the password stays the student's own and renews the key",
      () =>
        Effect.gen(function* () {
          const phone = yield* withPhone("dov", []);
          yield* phone.confirm(yield* changePassword("dov-5"));
          const stands = yield* phone.settled;
          const id = "2f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";
          yield* phone.write(yield* phone.homeworkOf(id, "Danach"));
          yield* phone.settled;

          const { renewal, records, wrappers } = yield* phone.run(
            Effect.flatMap(KeyServer.Service, (server) => server.state),
          );

          expect({
            stands,
            renewal,
            generations: records.length,
            own: wrappers.map(({ own }) => own),
            waiting: yield* phone.waiting,
          }).toEqual({
            stands: "current",
            renewal: false,
            generations: 2,
            own: [true],
            waiting: 0,
          });
        }),
    );

    it.effect(
      "the Notfallkarte opens the new key on a third device, without waiting for anything",
      () =>
        Effect.gen(function* () {
          const phone = yield* withPhone("eda", ["own"]);
          const code = yield* cardFrom(phone);
          yield* phone.run(NotebookKeysTesting.cardSaved);
          yield* resetPassword("eda");
          const computer = yield* signedIn("eda", 0);
          yield* computer.run(NotebookKeys.unlockWithCode(code));
          yield* computer.settled;
          const third = yield* signedIn("eda", 1);
          yield* third.run(NotebookKeys.unlockWithCode(code));
          yield* third.settled;

          const { renewal, records } = yield* third.run(
            Effect.flatMap(KeyServer.Service, (server) => server.state),
          );

          expect({ homework: yield* third.homework, renewal, generations: records.length }).toEqual(
            {
              homework: ["Seite 42"],
              renewal: false,
              generations: 2,
            },
          );
        }),
    );

    it.effect(
      "a passkey opens the notebook after a forgotten password, on the new computer and on the next device",
      () =>
        Effect.gen(function* () {
          yield* withPhone("ada", ["own"]);
          yield* resetPassword("ada");
          const computer = yield* signedIn("ada", 1);
          const locked = yield* computer.run(NotebookKeys.status);
          const said = yield* computer.passkey("own");
          yield* computer.settled;

          expect({
            locked,
            said,
            homework: yield* computer.homework,
            next: yield* onANewDevice("ada", 0, "own"),
          }).toEqual({
            // "Notizbuch entsperren" offers what this names, and says so where nothing opens it.
            locked: NotebookKeys.Status.Locked({
              opens: Option.some({ passkey: true, card: false }),
            }),
            ...opened,
            next: opened,
          });
        }),
    );

    // It keeps no key of its own, and nothing else is left to seal the new key to.
    it.effect(
      "a public computer renews with the passkey alone and sends what is written there",
      () =>
        Effect.gen(function* () {
          const phone = yield* withPhone("fay", ["own"]);
          yield* resetPassword("fay");
          const library = yield* signedIn("fay", 1, { publicComputer: true });
          const said = yield* library.passkey("own");
          yield* library.settled;
          const id = "1f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";
          yield* library.write(yield* phone.homeworkOf(id, "In der Bibliothek"));
          yield* library.settled;
          const next = yield* onANewDevice("fay", 2, "own");

          expect({
            said,
            waiting: yield* library.waiting,
            next: { said: next.said, homework: next.homework.toSorted() },
          }).toEqual({
            said: "opened",
            waiting: 0,
            next: { said: "opened", homework: ["In der Bibliothek", "Seite 42"] },
          });
        }),
    );

    // A renewal from there would leave the passkey out, the only way back this student has.
    it.effect.each([
      { until: "the passkey confirms it", account: "gia" },
      { until: "the day is over", account: "ida" },
    ] as const)(
      "after a reset entries wait on each device signed in with the password until $until",
      ({ until, account }) =>
        Effect.gen(function* () {
          const phone = yield* withPhone(account, ["own"]);
          const laptop = yield* signedIn(account, 0);
          yield* laptop.passkey("own");
          yield* laptop.settled;
          yield* resetPassword(account);
          yield* phone.signInAgain(yield* KeyStoreTesting.signsIn(account, "phone"));
          yield* laptop.signInAgain(yield* KeyStoreTesting.signsIn(account, "laptop"));

          const ids = ["3f0f1f0e", "4f0f1f0e"].map(
            (start) => `${start}-5f0a-4d3c-8b1a-2f6d1c9e4a55`,
          );

          yield* phone.write(yield* phone.homeworkOf(ids[0] ?? "", "Vom Handy"));
          yield* laptop.write(yield* phone.homeworkOf(ids[1] ?? "", "Vom Laptop"));

          const look = Effect.forEach(
            [phone, laptop],
            Effect.fnUntraced(function* (device) {
              const stands = yield* device.settled;
              const homework = (yield* device.homework).toSorted();

              return { stands, waiting: yield* device.waiting, homework };
            }),
            { concurrency: 1 },
          );

          const before = yield* look;

          if (until === "the passkey confirms it") {
            yield* phone.passkey("own");
          } else {
            yield* resetEarlier(account, 25);
          }

          yield* phone.settled;
          // The phone reads what the laptop sent after it.
          yield* look;
          const waits = { stands: "unconfirmed", waiting: 1 };
          const homework = ["Seite 42", "Vom Handy", "Vom Laptop"];
          const done = { stands: "current", waiting: 0, homework };

          expect({ before, after: yield* look }).toEqual({
            before: [
              { ...waits, homework: ["Seite 42", "Vom Handy"] },
              { ...waits, homework: ["Seite 42", "Vom Laptop"] },
            ],
            after: [done, done],
          });
        }),
    );

    // A public computer keeps no key, so what its renewal leaves is all that opens the notebook.
    it.effect("a card that waits doesn't take the place of the passkey on a public computer", () =>
      Effect.gen(function* () {
        const phone = yield* withPhone("tom", ["own"]);
        yield* cardFrom(phone);
        const library = yield* signedIn("tom", 1, { publicComputer: true });
        yield* library.passkey("own");
        yield* library.settled;
        yield* WaysIn.removeDevices("tom", ["tom-5"]);
        const waits = yield* library.settled;
        // "Mit Passkey bestätigen".
        yield* library.confirm(yield* KeyStoreTesting.signsIn("tom", "again", "passkey"));
        yield* library.run(
          NotebookKeys.afterConfirmation("tom-cred-own", Option.some(outputs.own)),
        );
        const confirmed = yield* library.settled;

        expect({ waits, confirmed, next: yield* onANewDevice("tom", 2, "own") }).toEqual({
          waits: "unconfirmed",
          confirmed: "current",
          next: opened,
        });
      }),
    );

    // The passkey confirms the sign-in there and brings no key, so the typed card is all that opens.
    it.effect(
      "a card typed on a public computer after a reset counts once a passkey confirmed",
      () =>
        Effect.gen(function* () {
          const phone = yield* withPhone("gil", ["own"]);
          const code = yield* cardFrom(phone);
          yield* resetPassword("gil");
          const library = yield* signedIn("gil", 1, { publicComputer: true });
          yield* library.run(NotebookKeys.unlockWithCode(code));
          const waits = yield* library.settled;
          yield* library.confirm(yield* KeyStoreTesting.signsIn("gil", "again", "passkey"));
          yield* library.run(NotebookKeys.afterConfirmation("gil-cred-own", Option.none()));
          const confirmed = yield* library.settled;
          const next = yield* signedIn("gil", 2);
          yield* next.run(NotebookKeys.unlockWithCode(code));
          yield* next.settled;

          expect({ waits, confirmed, homework: yield* next.homework }).toEqual({
            waits: "unconfirmed",
            confirmed: "current",
            homework: ["Seite 42"],
          });
        }),
    );

    // Building a renewal waits for a sync round, and somebody else may have signed in by then.
    it.effect("a renewal links no passkey of a sign-in that another one replaced meanwhile", () =>
      Effect.gen(function* () {
        yield* withPhone("uwe", ["own"]);
        const library = yield* signedIn("uwe", 1, { publicComputer: true });
        yield* library.passkey("own");
        yield* library.settled;
        yield* WaysIn.removeDevices("uwe", ["uwe-5"]);
        // As "Mit Passkey bestätigen" leaves it for the round below.
        yield* library.run(NotebookKeys.keepPasskey("uwe-cred-own", Option.some(outputs.own)));
        const later = yield* KeyStoreTesting.signsIn("uwe", "later");
        const keyring = yield* library.run(NotebookKeys.Keyring);
        const stands = yield* Ref.make("nothing");

        yield* library.run(
          NotebookKeys.upkeep((found) => Ref.set(stands, found)).pipe(
            Effect.provideService(NotebookKeys.Keyring, {
              ...keyring,
              rekey: (next, record) =>
                Effect.tap(keyring.rekey(next, record), () => library.confirm(later)),
            }),
          ),
        );

        const { keys } = yield* library.run(
          Effect.flatMap(WaysInServer.Service, (server) => server.list),
        );

        expect({ stands: yield* Ref.get(stands), due: keys.renewal }).toEqual({
          stands: "unconfirmed",
          due: true,
        });
      }),
    );

    // The renewal ends the passkey's link, so until the passkey is used the address is the way back.
    it.effect("after a reset the address goes once the passkey confirmed the new key", () =>
      Effect.gen(function* () {
        const phone = yield* withPhone("ben", ["own"]);
        yield* resetPassword("ben");

        const answers = Effect.fnUntraced(function* (session: string) {
          const left = yield* phone.run(
            AddressRemoval.left.pipe(
              Effect.catchTags({
                "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason),
              }),
            ),
          );

          const { status } = yield* post(
            Accounts.removeAddressPath,
            { email: "ben@example.test" },
            yield* AppServerTesting.tokenOf(session),
          );

          return { left, status };
        });

        const session = yield* KeyStoreTesting.signsIn("ben", "phone");
        yield* phone.signInAgain(session);
        const before = yield* answers(session);
        yield* phone.passkey("own");
        yield* phone.settled;
        const after = yield* answers("ben-5-own");

        expect({ before, after, next: yield* onANewDevice("ben", 1, "own") }).toEqual({
          before: { left: "not-fresh", status: 403 },
          after: { left: "passkey", status: 200 },
          next: opened,
        });
      }),
    );

    // The server measures the day, and the phone only asks it.
    it.effect.each([
      { when: "its clock is two days ahead", account: "mia", days: 2 },
      { when: "its clock is two days behind", account: "nia", days: -2 },
      { when: "it is offline until the day is over", account: "ole", days: 0 },
    ] as const)(
      "a phone waits for the day after a reset and then renews by itself: $when",
      ({ account, days }) =>
        Effect.gen(function* () {
          const phone = yield* withPhone(account, ["own"]);
          yield* resetPassword(account);
          yield* phone.signInAgain(yield* KeyStoreTesting.signsIn(account, "phone"));
          const id = "3f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";
          yield* phone.write(yield* phone.homeworkOf(id, "Vom Handy"));

          const look = Effect.gen(function* () {
            const stands = yield* phone.settled;

            return { stands, waiting: yield* phone.waiting };
          }).pipe(ImportTesting.at(DateTime.addDuration(yield* DateTime.now, Duration.days(days))));

          const before = yield* look;

          if (days === 0) yield* phone.latch(true);
          yield* resetEarlier(account, 25);

          if (days === 0) yield* phone.latch(false);

          expect({ before, after: yield* look }).toEqual({
            before: { stands: "unconfirmed", waiting: 1 },
            after: { stands: "current", waiting: 0 },
          });
        }),
    );

    it.effect("a second reset starts the day again, and the passkey still ends it at once", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const phone = yield* withPhone("pia", ["own"]);

        /** Signs in after a reset: how the phone stands, and for how many hours it would wait. */
        const signsIn = Effect.fnUntraced(function* (id: string) {
          yield* phone.signInAgain(yield* KeyStoreTesting.signsIn("pia", id));
          const stands = yield* phone.settled;

          const { renewalWaitsUntil: until } = yield* phone.run(
            Effect.flatMap(KeyServer.Service, (server) => server.state),
          );

          const now = yield* DateTime.now;

          return {
            stands,
            hours: until === null ? 0 : Math.round(Duration.toHours(DateTime.distance(now, until))),
          };
        });

        // Entered here, as the server mails an address one code a minute.
        yield* changePassword("pia-5");

        // By the clock that `signsIn` measures with and that dates a real reset.
        const earlier = DateTime.subtract(yield* DateTime.now, { hours: 23 });
        yield* sql`
          update auth_user set "passwordResetAt" = ${DateTime.toDateUtc(earlier)} where id = 'pia'
        `;

        const first = yield* signsIn("first");
        yield* resetPassword("pia");
        const second = yield* signsIn("second");
        yield* phone.passkey("own");
        const confirmed = yield* phone.settled;

        expect({ first, second, confirmed, next: yield* onANewDevice("pia", 1, "own") }).toEqual({
          first: { stands: "unconfirmed", hours: 1 },
          second: { stands: "unconfirmed", hours: 24 },
          confirmed: "current",
          next: opened,
        });
      }),
    );

    // It used the passkey without a connection, and the phone went before it was back online. Its
    // session is older than the renewal due, and too old for a new link.
    it.effect("a device that was offline while a key became due renews once it is confirmed", () =>
      Effect.gen(function* () {
        const phone = yield* withPhone("hal", ["own"]);

        const laptop = yield* AppServerTesting.device(
          "hal",
          yield* KeyStoreTesting.signedIn("hal", 11),
        );

        yield* laptop.online;
        yield* laptop.run(NotebookKeys.keepPasskey("hal-cred-own", Option.some(outputs.own)));
        const tablet = yield* signedIn("hal", 0);

        yield* tablet.run(
          Effect.flatMap(WaysInServer.Service, (ways) =>
            ways.remove({ sessions: ["hal-5"], passkeys: [], card: false }),
          ),
        );

        yield* laptop.run(NotebookKeys.settle);
        const id = "1f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";
        yield* laptop.write(yield* phone.homeworkOf(id, "Unterwegs"));
        const before = { stands: yield* laptop.settled, waiting: yield* laptop.waiting };
        yield* laptop.confirm(yield* KeyStoreTesting.signsIn("hal", "confirmed"));
        const after = { stands: yield* laptop.settled, waiting: yield* laptop.waiting };

        expect({ before, after }).toEqual({
          before: { stands: "unconfirmed", waiting: 1 },
          after: { stands: "current", waiting: 0 },
        });
      }),
    );

    it.effect("a second passkey opens it again once it is used where the notebook is open", () =>
      Effect.gen(function* () {
        yield* withPhone("bea", ["own", "second"]);
        yield* resetPassword("bea");
        const computer = yield* signedIn("bea", 2);
        yield* computer.passkey("own");
        yield* computer.settled;

        const unused = yield* onANewDevice("bea", 1, "second");
        yield* computer.passkey("second");

        expect({
          own: yield* onANewDevice("bea", 3, "own"),
          unused,
          used: yield* onANewDevice("bea", 4, "second"),
        }).toEqual({
          own: opened,
          unused: { said: "passkey-no-match", homework: [] },
          used: opened,
        });
      }),
    );

    it.effect.each([
      { by: "the phone", account: "kai" },
      { by: "the locked device", account: "lea" },
    ] as const)(
      "a device that is signed in but locked stays locked after a renewal: a device removed by $by",
      ({ by, account }) =>
        Effect.gen(function* () {
          const phone = yield* withPhone(account, ["second", "own"]);
          yield* phone.run(renewing([]));
          const tablet = yield* signedIn(account, 0);
          const before = yield* tablet.passkey("second");
          yield* tablet.settled;
          const lost = yield* KeyStoreTesting.signsIn(account, "lost");

          if (by === "the phone") {
            yield* phone.run(renewing([lost]));
          } else {
            yield* tablet.run(
              Effect.flatMap(WaysInServer.Service, (ways) =>
                ways.remove({ sessions: [lost], passkeys: [], card: false }),
              ),
            );
          }

          yield* phone.settled;
          const id = "5f0f1f0e-5f0a-4d3c-8b1a-2f6d1c9e4a55";
          yield* phone.write(yield* phone.homeworkOf(id, "Danach"));
          yield* phone.settled;
          yield* tablet.settled;
          const after = yield* tablet.run(use(account, "second"));
          yield* tablet.settled;

          const { renewal, records, wrappers } = yield* tablet.run(
            Effect.flatMap(KeyServer.Service, (server) => server.state),
          );

          expect({
            before,
            after,
            renewal,
            generations: records.length,
            own: wrappers.filter(({ own }) => own).length,
            locked: yield* tablet.homework,
            open: (yield* phone.homework).toSorted(),
          }).toEqual({
            before: "passkey-no-match",
            after: "passkey-no-match",
            renewal: false,
            generations: 3,
            own: 0,
            locked: [],
            open: ["Danach", "Seite 42"],
          });
        }),
    );
  });
});

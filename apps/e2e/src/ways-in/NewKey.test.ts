import { describe, expect, layer } from "@effect/vitest";
import { Accounts } from "@stu/api/Accounts";
import { KeyServer } from "@stu/app/src/features/keys/KeyServer.ts";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { WaysInServer } from "@stu/app/src/features/ways-in/WaysInServer.ts";
import { Wrapper } from "@stu/e2ee";
import { AuthTesting } from "@stu/server/src/auth/AuthTesting.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { SyncClient } from "@stu/sync/client";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { AppServerTesting } from "../device/AppServerTesting.ts";

const prf = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));

/** The student's own passkeys, by the id `AppServerTesting.passkeyRow` gives them. */
const outputs = { own: prf(7), second: prf(8) };

type Passkey = keyof typeof outputs;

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

    return yield* NotebookKeys.usePasskey(
      `${account}-cred-${which}`,
      Option.some(outputs[which]),
    ).pipe(
      Effect.as<NotebookKeys.Reason | "opened">("opened"),
      Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
      device.run,
    );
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

/** A phone with homework in the notebook, whose student has `passkeys` and signs in by password. */
const withPhone = Effect.fnUntraced(function* (account: string, passkeys: ReadonlyArray<Passkey>) {
  const sql = yield* SqlClient.SqlClient;
  const notebook = yield* AppServerTesting.student(account);
  const hash = yield* Effect.promise(() => AuthTesting.password.hash("das-alte-passwort"));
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

const post = Effect.fnUntraced(function* (path: string, body: Readonly<Record<string, string>>) {
  const request = HttpClientRequest.post(`${Accounts.path}${path}`).pipe(
    HttpClientRequest.bodyJsonUnsafe(body),
  );

  return (yield* (yield* HttpClient.HttpClient).execute(request)).status;
});

/** "Passwort vergessen?" with the code from the mail, which signs out every device. */
const resetPassword = Effect.fnUntraced(function* (account: string) {
  const email = `${account}@example.test`;
  yield* post("/email-otp/request-password-reset", { email });

  // The mail goes out after the answer.
  const { text } = yield* Queue.take(yield* AppServerTesting.Mailbox).pipe(
    Effect.repeat({ until: (mail) => mail.to === email }),
  );

  const otp = /\b\d{6}\b/u.exec(text)?.[0] ?? "no code";
  const password = "ein-neues-passwort";
  expect(yield* post("/email-otp/reset-password", { email, otp, password })).toBe(200);
});

describe.skipIf((Postgres18.socket ?? null) === null)("After a new notebook key", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    it.effect("a device that removed a lost one and unlocks with the card gets the new key", () =>
      Effect.gen(function* () {
        const phone = yield* withPhone("cid", []);
        const laptop = yield* signedIn("cid", 0);
        yield* phone.confirm(yield* KeyStoreTesting.signsIn("cid", "phone"));

        const code = yield* phone.run(
          NotebookKeys.replaceCard.pipe(
            Effect.andThen(NotebookKeys.pendingCard),
            Effect.map((card) => Redacted.value(Option.getOrThrow(card).text)),
          ),
        );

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
  });
});

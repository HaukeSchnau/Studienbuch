import { describe, expect, layer } from "@effect/vitest";
import { NotebookKeys } from "@stu/app/src/features/keys/NotebookKeys.ts";
import { Keychain } from "@stu/app/src/infra/keychain/Keychain.ts";
import { Containment } from "@stu/server/src/account/Containment.ts";
import { Lockouts } from "@stu/server/src/auth/Lockouts.ts";
import { KeyStore } from "@stu/server/src/keys/KeyStore.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { AppServerTesting } from "../device/AppServerTesting.ts";

/** The output of the student's own passkey, and one a thief made up for a link of their own. */
const outputs = {
  own: Redacted.make(new Uint8Array(32).fill(7)),
  planted: Redacted.make(new Uint8Array(32).fill(9)),
};

/** The `count`th device of `account`, which signs in now, online. */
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

  return device;
});

const unlock = (account: string, output: keyof typeof outputs = "own") =>
  NotebookKeys.usePasskey(`${account}-cred-own`, Option.some(outputs[output])).pipe(
    Effect.as<NotebookKeys.Reason | "opened">("opened"),
    Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
  );

/** What the passkey does on another new device, and the homework it shows there. */
const onANewDevice = Effect.fnUntraced(function* (
  account: string,
  count: number,
  output: keyof typeof outputs = "own",
) {
  const device = yield* signedIn(account, count);
  const said = yield* device.run(unlock(account, output));

  if (said === "opened") yield* device.settled;

  return { said, homework: yield* device.homework };
});

const opened = { said: "opened", homework: ["Seite 42"] };

/**
 * A student whose passkey opens the notebook and who has no Notfallkarte. An operator locked and
 * unlocked the account, and the phone that held the key is gone. With `planted`, a thief had put a
 * link of their own under the passkey on it.
 */
const lockedOut = Effect.fnUntraced(function* (
  account: string,
  { planted = false }: { readonly planted?: boolean } = {},
) {
  const notebook = yield* AppServerTesting.student(account);
  const phone = yield* signedIn(account, 5);
  yield* phone.run(NotebookKeys.settle);
  yield* phone.settled;
  yield* AppServerTesting.passkeyRow(account, "own");
  yield* phone.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-own`, outputs.own));

  if (planted) {
    yield* phone.run(NotebookKeys.addPasskeyWrapper(`${account}-cred-own`, outputs.planted));
  }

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
  yield* Containment.lock(account, "incident-1");
  yield* Lockouts.unlock(account);
});

/** One key round, and what it counted: whether a passkey or card opens the notebook. */
const counted = Effect.gen(function* () {
  const answers = yield* Ref.make<ReadonlyArray<boolean>>([]);

  yield* NotebookKeys.upkeep(
    () => Effect.void,
    (state) =>
      NotebookKeys.opensOnNewDevice(state).pipe(
        Effect.flatMap((opens) => Ref.update(answers, (all) => [...all, opens])),
        Effect.orDie,
      ),
  );

  return yield* Ref.get(answers);
});

describe.skipIf((Postgres18.socket ?? null) === null)("A passkey after an operator's lock", () => {
  layer(AppServerTesting.server, { excludeTestServices: true })((it) => {
    it.effect("opens the first new device, and after its renewal the second one too", () =>
      Effect.gen(function* () {
        yield* lockedOut("lia");
        const first = yield* signedIn("lia", 0);
        const said = yield* first.run(unlock("lia"));
        // The renewal drops the link and the same round brings it back, so nobody hears it was gone.
        const counts = yield* first.run(counted);
        yield* first.settled;

        expect({
          said,
          counts,
          renewalDue: yield* KeyStore.renewalDue("lia"),
          second: yield* onANewDevice("lia", 1),
        }).toEqual({ said: "opened", counts: [true], renewalDue: false, second: opened });
      }),
    );

    it.effect("opens a public computer, which renews with it, then two new devices", () =>
      Effect.gen(function* () {
        yield* lockedOut("mio");
        const library = yield* signedIn("mio", 0, { publicComputer: true });
        const said = yield* library.run(unlock("mio"));
        // It has no key of its own, so the renewal there carries the new link alone.
        const counts = yield* library.run(counted);
        yield* library.settled;

        expect({
          said,
          counts,
          renewalDue: yield* KeyStore.renewalDue("mio"),
          first: yield* onANewDevice("mio", 1),
          second: yield* onANewDevice("mio", 2),
        }).toEqual({
          said: "opened",
          counts: [true],
          renewalDue: false,
          first: opened,
          second: opened,
        });
      }),
    );

    it.effect("drops a link planted under it, whose output opens nothing after the renewal", () =>
      Effect.gen(function* () {
        yield* lockedOut("nia", { planted: true });
        const first = yield* signedIn("nia", 0);
        yield* first.run(unlock("nia"));
        yield* first.settled;

        expect({
          planted: yield* onANewDevice("nia", 1, "planted"),
          own: yield* onANewDevice("nia", 2),
        }).toEqual({ planted: { said: "passkey-no-match", homework: [] }, own: opened });
      }),
    );

    it.effect("isn't linked again once the student removed it on another device", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* lockedOut("pal");
        const first = yield* signedIn("pal", 0);
        yield* first.run(unlock("pal"));
        yield* sql`delete from auth_passkey where "userId" = 'pal'`;
        const stands = yield* first.settled;

        expect({ stands, second: (yield* onANewDevice("pal", 1)).said }).toEqual({
          stands: "current",
          second: "passkey-no-match",
        });
      }),
    );

    it.effect("isn't linked again by an app that stopped before the renewal, which says so", () =>
      Effect.gen(function* () {
        yield* lockedOut("oda");
        const first = yield* signedIn("oda", 0);
        const said = yield* first.run(unlock("oda"));
        const keychain = yield* first.run(Keychain.Store);
        const restarted = yield* signedIn("oda", 1, { keychain });
        yield* restarted.run(NotebookKeys.settle);
        yield* restarted.settled;

        expect({
          said,
          stored: yield* first.run(keychain.get("secret.test.pending-passkey")),
          opensOnlyHere: (yield* restarted.run(NotebookKeys.summary)).securedBy === "this-device",
          atSignOut: yield* restarted.run(NotebookKeys.atSignOut),
          second: (yield* onANewDevice("oda", 2)).said,
        }).toEqual({
          said: "opened",
          stored: Option.none(),
          opensOnlyHere: true,
          atSignOut: "lost",
          second: "passkey-no-match",
        });
      }),
    );
  });
});

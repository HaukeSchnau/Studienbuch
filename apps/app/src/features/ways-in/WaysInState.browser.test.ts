import { assert, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { KeysState } from "../keys/KeysState.ts";
import type { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { WaysInState } from "./WaysInState.ts";

const accountId = "lena";

const signsInOnly = {
  list: { fresh: true, devices: [], passkeys: [], card: null, added: [], keys: null },
  rows: {
    devices: [],
    passkeys: [
      {
        kind: "passkey",
        key: "pk",
        passkey: "pk",
        credentialId: "cred",
        title: "Passkey",
        facts: "",
        detail: "",
        wrappers: [],
      },
    ],
    card: Option.none(),
    unknown: [],
  },
  devicesOnly: false,
  takesNew: true,
  at: DateTime.makeUnsafe("2026-12-25T08:00:00Z"),
};

// A new account answers the first start, the Notfallkarte included, before anything asks it to
// secure the notebook.
it("the notice about a passkey that only signs in waits for the end of the first start", () => {
  const notice = (reading: AsyncResult.AsyncResult<Onboarding.Reading>) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.onlyDevices, true],
        [WaysInState.shown(accountId), AsyncResult.success(signsInOnly), { skipInitialRun: true }],
        [OnboardingState.reading(accountId), reading, { skipInitialRun: true }],
      ],
    });

    const found = registry.get(WaysInState.unlinkedPasskey(accountId));
    registry.dispose();

    return Option.isSome(found);
  };

  assert.deepStrictEqual(
    {
      loading: notice(AsyncResult.initial(true)),
      firstStart: notice(AsyncResult.success(Onboarding.Reading.Waiting())),
      after: notice(AsyncResult.success(Onboarding.Reading.NoSchool())),
      // As `OnboardingGate`, which then shows the tabs.
      unreadable: notice(AsyncResult.failure(Cause.die("unreadable"))),
    },
    { loading: false, firstStart: false, after: true, unreadable: true },
  );
});

// The server refuses a new card or passkey while a renewal is due, so no screen offers one.
it("a new card or passkey is offered only while the server takes one", () => {
  const offered = (stands: NotebookKeys.Reconciled, takesNew: Option.Option<boolean>) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.stands, stands],
        [
          WaysInState.shown(accountId),
          Option.match(takesNew, {
            onNone: () => AsyncResult.initial(true),
            onSome: (takes) => AsyncResult.success({ ...signsInOnly, takesNew: takes }),
          }),
          { skipInitialRun: true },
        ],
      ],
    });

    const found = registry.get(WaysInState.takesNew(accountId));
    registry.dispose();

    return found;
  };

  assert.deepStrictEqual(
    {
      usual: offered("current", Option.some(true)),
      // As a public computer after an operator's lock, which can't renew.
      renewalDue: offered("current", Option.some(false)),
      onTheOtherDevice: offered("keys-missing", Option.some(false)),
      review: offered("unreviewed", Option.none()),
      noAnswer: offered("current", Option.none()),
    },
    { usual: true, renewalDue: false, onTheOtherDevice: false, review: false, noAnswer: true },
  );
});

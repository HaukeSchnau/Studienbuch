import { assert, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { AccountState } from "../account/AccountState.ts";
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
        name: Option.none(),
        droppedAt: Option.none(),
        wrappers: [],
      },
    ],
    card: Option.none(),
    unknown: [],
  },
  devicesOnly: false,
  takesNew: true,
  at: DateTime.makeUnsafe("2026-12-25T08:00:00Z"),
  atHand: Option.none(),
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

    const found = registry.get(WaysInState.passkeyNotice(accountId));
    registry.dispose();

    return Option.isSome(found);
  };

  assert.deepStrictEqual(
    {
      loading: notice(AsyncResult.initial(true)),
      firstStart: notice(AsyncResult.success(Onboarding.Reading.Waiting({ school: true }))),
      after: notice(AsyncResult.success(Onboarding.Reading.NoSchool())),
      // As `OnboardingGate`, which then shows the tabs.
      unreadable: notice(AsyncResult.failure(Cause.die("unreadable"))),
    },
    { loading: false, firstStart: false, after: true, unreadable: true },
  );
});

// The server refuses a new card or passkey while a renewal is due, so no screen offers one. The page
// says why, and sends the student to another device only where this one can't end that by itself.
it("a new card or passkey is offered only while the server takes one", () => {
  const offered = (
    stands: NotebookKeys.Reconciled,
    takesNew: Option.Option<boolean>,
    publicComputer = false,
  ) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [KeysState.stands, stands],
        [AccountState.keepsNothing, AsyncResult.success(publicComputer), { skipInitialRun: true }],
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

    const here = registry.get(WaysInState.takesNew(accountId));
    const why = registry.get(WaysInState.whyNotNew(accountId));
    registry.dispose();

    return here ? "offered" : Option.getOrElse(why, () => "review");
  };

  assert.deepStrictEqual(
    {
      usual: offered("current", Option.some(true)),
      renewsItself: offered("current", Option.some(false)),
      // As after an operator's lock.
      publicComputer: offered("current", Option.some(false), true),
      keysMissing: offered("keys-missing", Option.some(false)),
      review: offered("unreviewed", Option.none()),
      reviewOnPublicComputer: offered("unreviewed", Option.some(false), true),
      waitsForSignIn: offered("unconfirmed", Option.some(false)),
      noAnswer: offered("current", Option.none()),
    },
    {
      usual: "offered",
      renewsItself: "renewal-due",
      publicComputer: "elsewhere",
      keysMissing: "elsewhere",
      review: "review",
      reviewOnPublicComputer: "review",
      waitsForSignIn: "review",
      noAnswer: "offered",
    },
  );
});

// Only where the browser may delete the notebook, only while nothing else opens it, and never twice.
it("the Übersicht warns of a browser that may delete the only way in", () => {
  const warns = ({
    state = "may be deleted" as StoragePersistence.State,
    onlyDevices = true,
    passkeys = [] as typeof signsInOnly.rows.passkeys,
    reading = Onboarding.Reading.NoSchool() as Onboarding.Reading,
    demo = false,
  }) => {
    const signed = {
      accountId,
      token: Option.none(),
      demo,
      publicComputer: false,
      schoolEnded: false,
    };

    const registry = AtomRegistry.make({
      initialValues: [
        [AccountState.current, AsyncResult.success(Option.some(signed)), { skipInitialRun: true }],
        [AccountState.keepsNothing, AsyncResult.success(false), { skipInitialRun: true }],
        [StoragePersistence.state(false), AsyncResult.success(state), { skipInitialRun: true }],
        [KeysState.onlyDevices, onlyDevices],
        [
          WaysInState.shown(accountId),
          AsyncResult.success({ ...signsInOnly, rows: { ...signsInOnly.rows, passkeys } }),
          { skipInitialRun: true },
        ],
        [
          OnboardingState.reading(accountId),
          AsyncResult.success(reading),
          { skipInitialRun: true },
        ],
      ],
    });

    const found = registry.get(WaysInState.browserWarns(accountId));
    registry.dispose();

    return found;
  };

  assert.deepStrictEqual(
    {
      mayBeDeleted: warns({}),
      browserKeepsIt: warns({ state: "kept" }),
      // It has a notice of its own.
      privateWindow: warns({ state: "memory only" }),
      cardOrPasskeyOpensIt: warns({ onlyDevices: false }),
      saidAboveTheTabs: warns({ passkeys: signsInOnly.rows.passkeys }),
      firstStart: warns({ reading: Onboarding.Reading.Waiting({ school: true }) }),
      // The server derives a persona's key again at every sign-in.
      demoAccount: warns({ demo: true }),
    },
    {
      mayBeDeleted: true,
      browserKeepsIt: false,
      privateWindow: false,
      cardOrPasskeyOpensIt: false,
      saidAboveTheTabs: false,
      firstStart: false,
      demoAccount: false,
    },
  );
});

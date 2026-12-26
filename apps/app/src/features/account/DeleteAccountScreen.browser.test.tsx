import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { AccountState } from "./AccountState.ts";
import { DeleteAccountScreen } from "./DeleteAccountScreen.tsx";
import { Deletion } from "./Deletion.ts";

// What the student can still do after a try that failed. Once the server deleted the account, "hold to
// delete" and "save your entries first" would both be untrue.
it.effect.each([
  { reason: "busy", button: 1, entries: 1 },
  { reason: "demo", button: 0, entries: 1 },
  { reason: "not-forgotten", button: 0, entries: 0 },
  { reason: "forget-failed", button: 0, entries: 0 },
] as const)("after $reason it offers only what still helps", ({ reason, button, entries }) =>
  Effect.gen(function* () {
    const { registry } = yield* AccountEngineTesting.offline(`delete-${reason}`, []);

    yield* AtomRegistry.getResult(registry, AccountState.current);
    registry.set(AccountState.deletionProblem, Option.some(reason));

    const screen = yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <DeleteAccountScreen />
          </RegistryContext.Provider>,
        ),
      ),
    );

    yield* Effect.promise(() =>
      expect.element(screen.getByText(Deletion.sentence[reason])).toBeVisible(),
    );

    expect({
      button: screen.getByRole("button", { name: "Zum Löschen halten" }).elements().length,
      entries: screen.getByText("Einträge vorher sichern").elements().length,
    }).toEqual({ button, entries });
  }).pipe(Effect.scoped),
);

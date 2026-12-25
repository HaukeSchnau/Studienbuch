import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Atom from "effect/reactivity/Atom";
import * as SqlClient from "effect/sql/SqlClient";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AccountState } from "./AccountState.ts";
import { SignOutButton } from "./SignOutButton.tsx";

/** The button as a screen shows it, for the account `engine` holds. */
const shown = (registry: AtomRegistry.AtomRegistry, offerRefusals: boolean) =>
  Effect.acquireDisposable(
    Effect.promise(() =>
      render(
        <RegistryContext.Provider value={registry}>
          <SignOutButton offerCard={false} offerRefusals={offerRefusals} />
        </RegistryContext.Provider>,
      ),
    ),
  );

// The lock screen shows this button. Until the student unlocked the app, nothing may touch the
// notebook's key (`KeyUpkeep` waits behind the lock too).
it.effect("leaves the notebook's key alone until it is pressed", () =>
  Effect.gen(function* () {
    const accountId = "sign-out-behind-lock";
    const { registry } = yield* AccountEngineTesting.offline(accountId, []);

    yield* AtomRegistry.getResult(registry, AccountState.current);
    const screen = yield* shown(registry, false);
    yield* Effect.promise(() => expect.element(screen.getByText("Abmelden")).toBeVisible());

    expect(registry.getNodes().has(KeysState.status(accountId))).toBe(false);
  }).pipe(Effect.scoped),
);

it.effect("offers no way to refused changes a locked notebook doesn't show", () =>
  Effect.gen(function* () {
    const accountId = "sign-out-locked";
    const { registry, result } = yield* AccountEngineTesting.offline(accountId, []);

    yield* result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            insert into sync_rejected_command
              (client_id, mutation_id, name, version, args, at, reason)
            values ('c', 1, 'homework.create', 1, '{"title":"Aufsatz"}', 0,
              '{"_tag":"Sync.BadEnvelope"}')
          `,
        ),
      ),
    );

    yield* AtomRegistry.getResult(registry, AccountState.current);
    const screen = yield* shown(registry, true);

    yield* Effect.promise(() => screen.getByText("Abmelden").click());
    yield* Effect.promise(() =>
      expect.element(screen.getByText(/1 Änderung wurde nicht übernommen/u)).toBeVisible(),
    );

    expect(screen.getByText("Ansehen").query()).toBeNull();
  }).pipe(Effect.scoped),
);

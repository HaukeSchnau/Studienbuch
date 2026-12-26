import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Atom from "effect/reactivity/Atom";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { AccountState } from "./AccountState.ts";
import { SignOutButton } from "./SignOutButton.tsx";

/** The button as a screen shows it, for the account `engine` holds. */
const shown = (registry: AtomRegistry.AtomRegistry, offerRefusals: boolean, offerCard = false) =>
  Effect.acquireDisposable(
    Effect.promise(() =>
      render(
        <RegistryContext.Provider value={registry}>
          <SignOutButton offerCard={offerCard} offerRefusals={offerRefusals} />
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

// A sheet that was swiped away keeps what was typed for the next time, on this device only. The page
// with the button stays open under the others, so it shows by now what came after it.
it.effect("asks before it forgets what a form still holds", () =>
  Effect.gen(function* () {
    const accountId = "sign-out-draft";
    const { registry, result } = yield* AccountEngineTesting.offline(accountId, []);
    yield* AtomRegistry.getResult(registry, AccountState.current);
    const screen = yield* shown(registry, false);
    yield* AtomRegistry.getResult(registry, AccountState.unsent(accountId));

    yield* result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        HomeworkState.draft({ accountId, key: "new" })
          .put(registry, { title: "Aufsatz" })
          .pipe(Effect.provide(KeyValueStore.layerSql())),
      ),
    );

    yield* Effect.promise(() => screen.getByText("Abmelden").click());
    yield* Effect.promise(() =>
      expect
        .element(screen.getByText(/^Du hast etwas angefangen und noch nicht eingetragen\./u))
        .toBeVisible(),
    );
  }).pipe(Effect.scoped),
);

// A device whose notebook is locked still shows a new card's code, which after a sign-up with it is the
// account's login. Signing out forgot it without a word.
it.effect.each([
  { where: "on a page", offerCard: true, button: 1, unlock: 0 },
  { where: "behind the app lock", offerCard: false, button: 0, unlock: 1 },
])(
  "asks before it forgets a code nobody confirmed, $where",
  ({ where, offerCard, button, unlock }) =>
    Effect.gen(function* () {
      const accountId = `sign-out-code-${where.replaceAll(" ", "-")}`;
      const { registry, result } = yield* AccountEngineTesting.offline(accountId, []);
      const code = Redacted.make(new Uint8Array(16).fill(7));
      const app = Atom.runtime(AccountEngine.app(accountId));
      yield* result(app.atom(NotebookKeys.holdCard({ code, endsAtSaved: false, unsaved: true })));
      yield* AtomRegistry.getResult(registry, AccountState.current);
      const screen = yield* shown(registry, false, offerCard);
      yield* Effect.promise(() => screen.getByText("Abmelden").click());
      yield* Effect.promise(() =>
        expect
          .element(screen.getByText(/^Der Code deiner Notfallkarte steht noch auf diesem Gerät\./u))
          .toBeVisible(),
      );

      expect([
        screen.getByText("Code ansehen").elements().length,
        screen.getByText(/Entsperre die App, wenn du den Code noch ansehen willst\.$/u).elements()
          .length,
      ]).toEqual([button, unlock]);

      yield* Effect.promise(() => screen.getByText("Abbrechen").click());
      const held = yield* result(app.atom(NotebookKeys.pendingCard));
      expect(Option.exists(held, (card) => card.unsaved)).toBe(true);
    }).pipe(Effect.scoped),
);

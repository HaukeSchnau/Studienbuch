import { RegistryContext } from "@effect/atom-react";
import { assert, expect, it } from "@effect/vitest";
import { Notebook, NotebookProfile } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { TabOwner } from "../../infra/device/TabOwner.ts";
import { VirtualDevice } from "../../infra/device/VirtualDevice.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { RecoveryCode } from "@stu/e2ee";
import { render } from "../../infra/testing/render.tsx";
import { PublicComputerGuard } from "./PublicComputerGuard.tsx";

const notebook = Notebook.Id.make("nb-guarded-lena");

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

/** Whether the browser would ask before this tab reloads or closes. */
const asksBeforeLeaving = () => {
  const leaving = new Event("beforeunload", { cancelable: true });

  window.dispatchEvent(leaving);

  return leaving.defaultPrevented;
};

/** Signs `accountId` in on a public computer, and returns how to write Lena's name offline. */
const signInPublic = (registry: AtomRegistry.AtomRegistry, accountId: string) =>
  Effect.gen(function* () {
    yield* AtomRegistry.getResult(
      registry,
      Atom.runtime(AccountEngine.device).atom(
        Effect.flatMap(SessionStore.Service, (store) =>
          store.signedIn(
            { accountId, token: Redacted.make(`token-${accountId}`), demo: false },
            true,
          ),
        ),
      ),
      { suspendOnWaiting: true },
    );

    return () =>
      AtomRegistry.getResult(
        registry,
        Atom.runtime(AccountEngine.app(accountId)).atom(
          Effect.gen(function* () {
            const sync = yield* SyncClient.Service;
            const sql = yield* SqlClient.SqlClient;

            yield* sync.setOffline(true);
            yield* sql`insert into sync_space (id, kind, role, version) values (${notebook}, 'notebook', 'owner', 1)`;
            yield* sql`insert into base_row (space, tbl, id, version, data) values (${notebook}, 'Notebook', ${notebook}, 1, '{"schoolId":"demo"}')`;
            yield* sync.mutate(NotebookProfile.set, { notebook, displayName: lena, adult: false });
          }),
        ),
        { suspendOnWaiting: true },
      );
  });

const signOut = (registry: AtomRegistry.AtomRegistry, accountId: string) =>
  AtomRegistry.getResult(
    registry,
    Atom.runtime(AccountEngine.device).atom(
      Effect.flatMap(SessionStore.Service, (store) =>
        AccountEngine.forget(accountId, Option.none(), store.forget),
      ),
    ),
    { suspendOnWaiting: true },
  );

// On a school computer, Lena's account and her offline changes live only in this tab. Closing it
// asks while a change waits, and a second tab's "Hier verwenden" leaves this one as it is and says
// why, instead of reloading it and losing both.
it.effect("keeps a public computer's tab and its unsent change, and says why", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const device = VirtualDevice.current;

    assert.strictEqual(yield* Effect.promise(() => TabOwner.claim(device)), "owner");

    const write = yield* signInPublic(registry, "guarded-lena");

    yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <PublicComputerGuard />
          </RegistryContext.Provider>,
        ),
      ),
    );

    yield* write();
    // The guard asks once it holds the tab: a takeover before that would reload the test's frame.
    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(true));

    const refused = yield* Effect.promise(() => TabOwner.takeOver(device));
    const locks = yield* Effect.promise(() => navigator.locks.query());

    yield* signOut(registry, "guarded-lena");
    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(false));

    assert.deepStrictEqual(
      {
        refused: Option.map(refused, (reason) => reason.includes("1 Änderung")),
        owner: (locks.held ?? []).filter((lock) => lock.name === `studienbuch:${device}`).length,
        waiting: (locks.pending ?? []).length,
        parked: sessionStorage.getItem(`studienbuch:${device}:parked`) !== null,
      },
      {
        refused: Option.some(true),
        owner: 1,
        waiting: 0,
        parked: false,
      },
    );
  }).pipe(Effect.scoped),
);

// A card typed to sign in opened a key this tab started, and its wrapper hasn't reached the server:
// closing the tab now would leave the key with no way back.
it.effect("asks before a public computer's tab closes while a Notfallkarte waits", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    yield* signInPublic(registry, "carded-lena");

    yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <PublicComputerGuard />
          </RegistryContext.Provider>,
        ),
      ),
    );

    yield* AtomRegistry.getResult(
      registry,
      Atom.runtime(AccountEngine.app("carded-lena")).atom(
        Effect.flatMap(RecoveryCode.generate, ({ bytes: code }) =>
          NotebookKeys.holdCard({ code, endsAtSaved: false, unsaved: false }),
        ),
      ),
      { suspendOnWaiting: true },
    );

    registry.refresh(KeysState.pendingCard("carded-lena"));
    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(true));

    yield* signOut(registry, "carded-lena");
    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(false));
  }).pipe(Effect.scoped),
);

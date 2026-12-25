import { RegistryContext } from "@effect/atom-react";
import { assert, expect, it } from "@effect/vitest";
import { Accounts } from "@stu/api/Accounts";
import { Notebook, NotebookProfile } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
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
import { AccountState } from "./AccountState.ts";
import { PublicComputerGuard } from "./PublicComputerGuard.tsx";

const notebook = Notebook.Id.make("nb-guarded-lena");

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

/** Whether the browser would ask before this tab reloads or closes. */
const asksBeforeLeaving = () => {
  const leaving = new Event("beforeunload", { cancelable: true });

  window.dispatchEvent(leaving);

  return leaving.defaultPrevented;
};

/**
 * Signs `accountId` in, on a public computer unless `publicComputer` is false, and returns how to
 * write Lena's name offline.
 */
const signIn = (registry: AtomRegistry.AtomRegistry, accountId: string, publicComputer = true) =>
  Effect.gen(function* () {
    yield* AtomRegistry.getResult(
      registry,
      Atom.runtime(AccountEngine.device).atom(
        Effect.flatMap(SessionStore.Service, (store) =>
          store.signedIn(
            { accountId, token: Redacted.make(`token-${accountId}`), demo: false },
            publicComputer,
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

const signOutUrl = new URL(`${Accounts.path}/sign-out`, window.location.origin).href;

/** How many sign-outs this page sent: the browser lists every request it finished. */
const signOutsSent = () => performance.getEntriesByName(signOutUrl).length;

/** Closes the tab, or leaves the page for Back when `persisted`, as far as the page can tell. */
const leave = (persisted = false) =>
  window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted }));

/** Renders the guard once `AccountState.current` names the account the device holds. */
const guard = (registry: AtomRegistry.AtomRegistry) =>
  Effect.andThen(
    AtomRegistry.getResult(registry, AccountState.current),
    Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <PublicComputerGuard />
          </RegistryContext.Provider>,
        ),
      ),
    ),
  );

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

    const write = yield* signIn(registry, "guarded-lena");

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
    yield* signIn(registry, "carded-lena");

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

// A refused change left the outbox, and its card in this tab is the only copy of what Lena wrote.
it.effect("keeps a public computer's tab with a refused change until she lets it go", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const device = VirtualDevice.current;
    const rejected = { clientId: "client-lena", mutationId: 1 };

    assert.strictEqual(yield* Effect.promise(() => TabOwner.claim(device)), "owner");
    yield* signIn(registry, "refused-lena");
    yield* guard(registry);

    const engine = Atom.runtime(AccountEngine.app("refused-lena"));

    // As a pull leaves the homework the server refused.
    yield* AtomRegistry.getResult(
      registry,
      engine.atom(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const reactivity = yield* Reactivity.Reactivity;

          yield* sql`
            insert into sync_rejected_command
              (client_id, mutation_id, name, version, args, at, reason)
            values (${rejected.clientId}, ${rejected.mutationId}, 'homework.create', 1,
              '{"title":"Aufsatz"}', 0, '{"_tag":"Sync.BadEnvelope"}')
          `;
          yield* reactivity.invalidate(SyncClient.refusals.keys);
        }),
      ),
      { suspendOnWaiting: true },
    );

    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(true));

    // "Ansehen" in the sign-out's question leads to the homework's cards.
    const held = yield* AtomRegistry.getResult(registry, AccountState.unsent("refused-lena"));
    assert.deepInclude(held, { count: 0, refused: 1, refusedIn: "homework" });

    const refused = yield* Effect.promise(() => TabOwner.takeOver(device));

    yield* AtomRegistry.getResult(
      registry,
      engine.atom(Effect.flatMap(SyncClient.Service, (sync) => sync.dismiss(rejected))),
      { suspendOnWaiting: true },
    );
    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(false));

    assert.isTrue(Option.exists(refused, (reason) => reason.includes("1 Änderung")));
    yield* signOut(registry, "refused-lena");
  }).pipe(Effect.scoped),
);

// Closing a school computer's tab forgets Lena's session there, so the server ends it too: the
// device wrapper bound to it then stops receiving the notebook's renewals (ADR 0045).
it.effect("ends a public computer's session on the server when its tab closes", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    performance.clearResourceTimings();

    const write = yield* signIn(registry, "leaving-lena");
    yield* guard(registry);

    // She confirms the browser's question about her unsent change, and the tab goes.
    yield* write();
    yield* Effect.promise(() => expect.poll(asksBeforeLeaving).toBe(true));
    leave();
    yield* Effect.promise(() => expect.poll(signOutsSent).toBe(1));

    // A page the browser keeps for Back would let the next person reopen it, so it ends too, and
    // shows nothing until it reloads.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => document.documentElement.style.removeProperty("visibility")),
    );
    leave(true);
    yield* Effect.promise(() => expect.poll(signOutsSent).toBe(2));
    assert.strictEqual(getComputedStyle(document.body).visibility, "hidden");
    yield* signOut(registry, "leaving-lena");
  }).pipe(Effect.scoped),
);

// Lena's own browser keeps her session across closing the tab, so leaving it sends nothing.
it.effect("keeps an own device's session when its tab closes", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    performance.clearResourceTimings();

    yield* signIn(registry, "staying-lena", false);
    yield* guard(registry);

    leave();
    // A marker sent after the leave: a sign-out the leave started would be listed once it returns.
    yield* HttpClient.get(new URL("/after-leaving", window.location.origin)).pipe(
      Effect.provide(FetchHttpClient.layer),
    );

    assert.strictEqual(signOutsSent(), 0);
    yield* signOut(registry, "staying-lena");
  }).pipe(Effect.scoped),
);

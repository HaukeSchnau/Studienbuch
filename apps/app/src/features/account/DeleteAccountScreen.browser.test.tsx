import { RegistryContext } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { Ports } from "@stu/sync/client";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as SqlClient from "effect/sql/SqlClient";

import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
import { EntriesRow } from "../export/EntriesRow.tsx";
import { EntriesState } from "../export/EntriesState.ts";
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
    const accountId = `delete-${reason}`;
    // A public computer gets no file.
    const { registry, result } = yield* AccountEngineTesting.offline(accountId, [], [], false);

    yield* AtomRegistry.getResult(registry, AccountState.current);
    registry.set(AccountState.deletionProblem, Option.some(reason));
    yield* result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        EntriesState.lacking(accountId)
          .put(registry, { missing: 1, again: true })
          .pipe(Effect.provide(KeyValueStore.layerSql())),
      ),
    );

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

    // Many open the file only once the account is gone.
    yield* Effect.promise(() =>
      expect.element(screen.getByText(/^In der PDF fehlt ein Foto/u)).toBeVisible(),
    );

    expect({
      button: screen.getByRole("button", { name: "Zum Löschen halten" }).elements().length,
      entries: screen.getByText("Einträge vorher sichern").elements().length,
    }).toEqual({ button, entries });
  }).pipe(Effect.scoped),
);

// The file is made of what the button deletes, and its photos still come from the server.
it.effect("nothing deletes the account while the file of its entries is being made", () =>
  Effect.gen(function* () {
    const accountId = "delete-making";

    const { registry } = yield* AccountEngineTesting.offline(accountId, [
      ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
    ]);

    yield* AtomRegistry.getResult(registry, AccountState.current);

    const screen = yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <DeleteAccountScreen />
          </RegistryContext.Provider>,
        ),
      ),
    );

    registry.mount(EntriesState.source(accountId));
    registry.mount(PdfFile.writer);
    // The account's engine and the PDF's module load first, which takes seconds on a busy host.
    yield* Effect.promise(() =>
      expect.poll(() => EntriesState.isReady(registry, accountId), { timeout: 15_000 }).toBe(true),
    );

    // The file notes in the account's database what it lacks, and something else holds that for the
    // whole test.
    const holds = yield* Deferred.make<void>();

    registry.mount(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(SqlClient.SqlClient, (sql) =>
          sql.withTransaction(Effect.andThen(Deferred.succeed(holds, undefined), Effect.never)),
        ),
      ),
    );

    yield* Deferred.await(holds);
    const button = screen.getByRole("button", { name: "Zum Löschen halten" });
    yield* Effect.promise(() => expect.element(button).toBeEnabled());
    registry.set(EntriesState.save(accountId), "with-photos");

    yield* Effect.promise(() => expect.element(button).toBeDisabled());
    expect(registry.get(AccountState.deleteAccount)).toEqual(AsyncResult.initial());
  }).pipe(Effect.scoped),
);

// On a wide window Profil's list, with "Einträge sichern", stands beside "Konto löschen".
it.effect("no file begins in Profil's list while the account beside it is being deleted", () =>
  Effect.gen(function* () {
    const accountId = "delete-beside";

    const { registry, result, arrived } = yield* AccountEngineTesting.offline(
      accountId,
      [["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }]],
      [],
      // A public computer gets no file.
      false,
    );

    // The device holds the notebook's key and all of its rows.
    yield* result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
          secrets.set("root-key", new Uint8Array(32).fill(7)),
        ),
      ),
    );
    yield* arrived;
    yield* AtomRegistry.getResult(registry, AccountState.current);

    const screen = yield* Effect.acquireDisposable(
      Effect.promise(() =>
        render(
          <RegistryContext.Provider value={registry}>
            <EntriesRow accountId={accountId} />
          </RegistryContext.Provider>,
        ),
      ),
    );

    const row = screen.getByRole("button", { name: /^Einträge sichern/u });
    yield* Effect.promise(() => expect.element(row).toBeEnabled());

    // The server never answers.
    const server = vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise(() => {}));
    yield* Effect.addFinalizer(() => Effect.sync(() => server.mockRestore()));
    registry.set(AccountState.deleteAccount, undefined);

    yield* Effect.promise(() => expect.element(row).toBeDisabled());
    expect(registry.get(AccountState.deleteAccount).waiting).toBe(true);
  }).pipe(Effect.scoped),
);

import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as SqlClient from "effect/sql/SqlClient";

import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { render } from "../../infra/testing/render.tsx";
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

import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../auth/SessionStore.ts";
import { AccountEngine } from "./AccountEngine.ts";

// A signed-in account's engine for the state tests of the features, offline and in memory.

export * as AccountEngineTesting from "./AccountEngineTesting.ts";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** One row as a pull leaves it: its space, table, id and data. */
export type Pulled = readonly [space: string, table: string, id: string, data: object];

/**
 * `accountId` signed in on a public computer, so its engine keeps its data in memory, offline, with
 * the notebook `nb-lena` and `rows` pulled. `initialValues` go to the registry, as for a phone's own
 * services.
 */
export const offline = Effect.fnUntraced(function* (
  accountId: string,
  rows: ReadonlyArray<Pulled>,
  initialValues: NonNullable<Parameters<typeof AtomRegistry.make>[0]>["initialValues"] = [],
) {
  // As long as the app's own registry keeps the atoms of a screen that closed.
  const registry = AtomRegistry.make({ defaultIdleTTL: 400, initialValues });
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

  const result = <A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true });

  yield* result(
    Atom.runtime(AccountEngine.device).atom(
      Effect.flatMap(SessionStore.Service, (store) =>
        store.signedIn({ accountId, token: Redacted.make("token"), demo: false }, true),
      ),
    ),
  );

  const runtime = Atom.runtime(AccountEngine.app(accountId));
  registry.mount(runtime);

  yield* result(
    runtime.atom(
      Effect.gen(function* () {
        yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          insert into sync_space (id, kind, role, version) values
            ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1)
        `;

        for (const [space, table, id, data] of [
          ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
          ...rows,
        ] satisfies ReadonlyArray<Pulled>) {
          yield* sql`
            insert into base_row (space, tbl, id, version, data)
            values (${space}, ${table}, ${id}, 1, ${json(data)})
          `;
        }
      }),
    ),
  );

  /** The names of the changes that wait for the server, read after every write begun before. */
  const waiting = Effect.suspend(() =>
    result(
      runtime.atom(
        Effect.map(SyncClient.pending.run(), (commands) => commands.map((each) => each.name)),
      ),
    ),
  );

  /** A press whose screen closes in the same moment and resets the action, as the sheets do. */
  const pressAndClose = <R, W>(action: Atom.Writable<R, W | Atom.Reset>, press: W) => {
    const close = registry.mount(action);

    registry.set(action, press);
    registry.set(action, Atom.Reset);
    close();
  };

  return { registry, result, waiting, pressAndClose };
});

/** What {@link offline} gives a test. */
export type Offline = Effect.Success<ReturnType<typeof offline>>;

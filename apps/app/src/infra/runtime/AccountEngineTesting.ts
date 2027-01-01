import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { SessionStore } from "../auth/SessionStore.ts";
import { AccountEngine } from "./AccountEngine.ts";
import { PulledTesting } from "./PulledTesting.ts";

// A signed-in account's engine for the state tests of the features, offline and in memory.

export * as AccountEngineTesting from "./AccountEngineTesting.ts";

/** One row as a pull leaves it, which `PulledTesting` checks. */
export type Pulled = PulledTesting.Row;

/**
 * `accountId` signed in, offline, with the notebook `nb-lena` and `rows` pulled. It is on a public
 * computer, so its engine keeps its data in memory, unless the test is about a device of the
 * student's own. `initialValues` go to the registry, as for a phone's own services. An atom that
 * reads others works out its own value again as soon as one of them changes, such as at the sign-in.
 */
export const offline = Effect.fnUntraced(function* (
  accountId: string,
  rows: ReadonlyArray<Pulled>,
  initialValues: NonNullable<Parameters<typeof AtomRegistry.make>[0]>["initialValues"] = [],
  publicComputer: boolean = true,
) {
  // As long as the app's own registry keeps the atoms of a screen that closed.
  const registry = AtomRegistry.make({ defaultIdleTTL: 400, initialValues });
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

  const result = <A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true });

  yield* result(
    Atom.runtime(AccountEngine.device).atom(
      Effect.flatMap(SessionStore.Service, (store) =>
        store.signedIn({ accountId, token: Redacted.make("token"), demo: false }, publicComputer),
      ),
    ),
  );

  // The browser's storage outlives the test.
  if (!publicComputer) {
    yield* Effect.addFinalizer(() =>
      Effect.orDie(
        result(
          Atom.runtime(AccountEngine.device).atom(
            AccountEngine.forgetIfHeld(accountId, Effect.void),
          ),
        ),
      ),
    );
  }

  const runtime = Atom.runtime(AccountEngine.app(accountId));
  registry.mount(runtime);

  yield* result(
    runtime.atom(
      Effect.gen(function* () {
        yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
        yield* PulledTesting.spaces({ "nb-lena": "notebook", demo: "school" });

        yield* PulledTesting.rows([
          ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
          ...rows,
        ]);
      }),
    ),
  );

  // Each pull comes at a later version, so it can change a row the device already holds.
  const version = MutableRef.make(1);

  /** A later pull brings `more`, which the screens then read. */
  const pulls = (more: ReadonlyArray<Pulled>) =>
    result(
      runtime.atom(
        Effect.andThen(
          PulledTesting.rows(more, MutableRef.incrementAndGet(version)),
          Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
            reactivity.invalidate(more.map(([, table]) => table)),
          ),
        ),
      ),
    );

  /** Every space has arrived whole, as after a first pull. Until then their rows are still arriving. */
  const arrived = Effect.suspend(() =>
    result(
      runtime.atom(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`update sync_space set synced_at = 0, first_synced_at = 0`,
        ),
      ),
    ),
  );

  /** From now on the device is full for whatever is kept under an id that ends in `suffix`. */
  const fill = (suffix: string) =>
    result(
      runtime.atom(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) =>
            sql`create trigger full before insert on effect_key_value_store when new.id like ${sql.literal(`'%${suffix}'`)} begin select raise(abort, 'full'); end`,
        ),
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

  /** {@link waiting} once there are `count`, for a write that reads before it. */
  const waitingAfter = (count: number) =>
    AtomRegistry.toStreamResult(registry, SyncQuery.family(runtime, SyncClient.pending)()).pipe(
      Stream.map((commands) => commands.map((each) => each.name)),
      Stream.filter((names) => names.length >= count),
      Stream.runHead,
      Effect.raceFirst(TestClock.withLive(Effect.as(Effect.sleep("5 seconds"), Option.none()))),
      Effect.map(Option.getOrElse((): ReadonlyArray<string> => [])),
    );

  /**
   * The refused changes the cards show, once there are `count`: each one's name and its reason's
   * tag. None after a second without them.
   */
  const refusedAfter = (count: number) =>
    AtomRegistry.toStreamResult(registry, SyncQuery.family(runtime, SyncClient.refusals)()).pipe(
      Stream.filter((all) => all.length >= count),
      Stream.runHead,
      Effect.raceFirst(TestClock.withLive(Effect.as(Effect.sleep("1 second"), Option.none()))),
      Effect.map((all) =>
        Option.getOrElse(all, () => []).map(({ name, reason }) => [name, reason._tag] as const),
      ),
    );

  /** A press whose screen closes in the same moment and resets the action, as the sheets do. */
  const pressAndClose = <R, W>(action: Atom.Writable<R, W | Atom.Reset>, press: W) => {
    const close = registry.mount(action);

    registry.set(action, press);
    registry.set(action, Atom.Reset);
    close();
  };

  return {
    registry,
    result,
    arrived,
    pulls,
    fill,
    waiting,
    waitingAfter,
    refused: Effect.suspend(() => refusedAfter(1)),
    refusedAfter,
    pressAndClose,
  };
});

/** What {@link offline} gives a test. */
export type Offline = Effect.Success<ReturnType<typeof offline>>;

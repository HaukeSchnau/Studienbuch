import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as SqlClient from "effect/sql/SqlClient";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { WeekState } from "./WeekState.ts";

// A browser test only because the engine's imports need a browser.

/** Meine Woche's card at a school without a timetable, whose rows have all arrived, or not yet. */
const card = Effect.fnUntraced(function* (accountId: string, arrived: boolean) {
  const { registry, result } = yield* AccountEngineTesting.offline(accountId, [
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
  ]);

  yield* result(
    Atom.runtime(AccountEngine.app(accountId)).atom(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) =>
          sql`update sync_space set first_synced_at = ${arrived ? 1 : null} where id = 'demo'`,
      ),
    ),
  );

  // Only the spaces tell a missing plan from a late one, so they are read first.
  registry.mount(DeviceStatus.spaces(accountId));

  yield* AtomRegistry.toStream(registry, DeviceStatus.spaces(accountId)).pipe(
    Stream.filter(AsyncResult.isSuccess),
    Stream.runHead,
  );

  return yield* AtomRegistry.toStream(registry, WeekState.week({ accountId, page: 0 })).pipe(
    Stream.filter(Option.isSome),
    Stream.map((shown) => shown.value.card._tag),
    Stream.runHead,
  );
});

it.effect("says that a plan is missing only once the school's rows have all arrived", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* card("week-arriving", false), Option.some("Reading"));
    assert.deepStrictEqual(yield* card("week-arrived", true), Option.some("NoTimetable"));
  }).pipe(Effect.scoped),
);

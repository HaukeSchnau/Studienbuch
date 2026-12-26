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

/** Meine Woche's card without a timetable, on a device that holds the `arrived` ones of its schools whole. */
const card = Effect.fnUntraced(function* (
  accountId: string,
  { schools, arrived }: { schools: ReadonlyArray<string>; arrived: ReadonlyArray<string> },
) {
  const { registry, result } = yield* AccountEngineTesting.offline(accountId, [
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
  ]);

  yield* result(
    Atom.runtime(AccountEngine.app(accountId)).atom(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        for (const school of schools) {
          yield* sql`
            insert into sync_space (id, kind, role, version, first_synced_at)
            values (${school}, 'school', 'reader', 1, ${arrived.includes(school) ? 1 : null})
            on conflict (id) do update set first_synced_at = excluded.first_synced_at
          `;
        }
      }),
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

it.effect.each([
  { name: "one-arriving", schools: ["demo"], arrived: [], says: "Reading" },
  { name: "one-arrived", schools: ["demo"], arrived: ["demo"], says: "NoTimetable" },
  // The other school says nothing about the plan of the student's own.
  { name: "other-arrived", schools: ["demo", "other"], arrived: ["other"], says: "Reading" },
  {
    name: "both-arrived",
    schools: ["demo", "other"],
    arrived: ["demo", "other"],
    says: "NoTimetable",
  },
])(
  "$name: a plan is missing only once every school's rows have arrived",
  ({ name, says, ...held }) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* card(`week-${name}`, held), Option.some(says));
    }),
);

import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { NotebookSchool } from "./NotebookSchool.ts";

const day = Schema.decodeSync(CivilTime.PlainDate);

it.each([
  { today: "2027-07-30", passed: false },
  { today: "2027-07-31", passed: true },
  { today: "2027-08-01", passed: true },
])("the school's end has come from its day on: $today", ({ today, passed }) => {
  expect(NotebookSchool.ending(Option.some(day("2027-07-31")), day(today))).toEqual(
    Option.some({ endsOn: day("2027-07-31"), passed }),
  );
});

// Lena's notebook is at the demo school, and her account also holds a school that is leaving. The
// app names only the end of the school it shows. The operator records the demo school's exit, which
// a pull brings as its `SchoolEnd` row, then cancels it, which a pull takes away.
it.effect("the device holds the shown school's end from its record until its cancel", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const accountId = "ending-lena";

    // Signed in on a public computer, so the engine keeps its data in memory.
    yield* AtomRegistry.getResult(
      registry,
      Atom.runtime(AccountEngine.device).atom(
        Effect.flatMap(SessionStore.Service, (store) =>
          store.signedIn({ accountId, token: Redacted.make("token"), demo: false }, true),
        ),
      ),
    );

    const runtime = Atom.runtime(AccountEngine.app(accountId));
    registry.mount(runtime);

    const onEngine = <A, E>(
      effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient | Reactivity.Reactivity>,
    ) => AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

    // What a pull does: write the rows, then invalidate their table.
    const pulled = (write: Effect.Effect<unknown, SqlError.SqlError, SqlClient.SqlClient>) =>
      onEngine(
        Effect.andThen(
          write,
          Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
            reactivity.invalidate(["SchoolEnd"]),
          ),
        ),
      );

    yield* onEngine(
      Effect.gen(function* () {
        yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          insert into sync_space (id, kind, role, version) values
            ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1),
            ('leaving', 'school', 'reader', 1)
        `;

        yield* sql`
          insert into base_row (space, tbl, id, version, data) values
            ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
            ('demo', 'School', 'demo', 1, '{"name":"Demo-Gymnasium","timeZone":"Europe/Berlin"}'),
            ('leaving', 'SchoolEnd', 'leaving', 1, '{"endsOn":"2027-06-30"}')
        `;
      }),
    );

    const held = SyncQuery.family(runtime, NotebookSchool.query)();
    registry.mount(held);

    /** Waits until the device holds `expected` as the shown school's end. */
    const holds = (expected: string | undefined) =>
      AtomRegistry.toStreamResult(registry, held).pipe(
        Stream.map((now) => Option.getOrUndefined(Option.map(now.endsOn, CivilTime.format))),
        Stream.filter((now) => now === expected),
        Stream.runHead,
      );

    expect(yield* holds(undefined), "another school's end").toEqual(Option.some(undefined));

    yield* pulled(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`
          insert into base_row (space, tbl, id, version, data) values
            ('demo', 'SchoolEnd', 'demo', 2, '{"endsOn":"2027-07-31"}')
        `,
      ),
    );

    expect(yield* holds("2027-07-31"), "after the record").toEqual(Option.some("2027-07-31"));

    yield* pulled(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`delete from base_row where space = 'demo' and tbl = 'SchoolEnd'`,
      ),
    );

    expect(yield* holds(undefined), "after the cancel").toEqual(Option.some(undefined));
  }).pipe(Effect.scoped),
);

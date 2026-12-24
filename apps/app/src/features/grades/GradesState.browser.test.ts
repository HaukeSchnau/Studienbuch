import { expect, it } from "@effect/vitest";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { GradesState } from "./GradesState.ts";

const accountId = "grades-confirmed-lena";

const grade = (date: string) =>
  JSON.stringify({ courseId: "ma", termId: "2026-1", kind: "Written", value: 2, date });

// The view lists waiting rows first. Lena saves a grade, and the server confirms it: the grade
// keeps its place, so the list doesn't move under her or draw again.
it.effect("a confirmed grade keeps its place in what the device reads", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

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

    yield* AtomRegistry.getResult(
      registry,
      runtime.atom(
        Effect.gen(function* () {
          yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
          const sql = yield* SqlClient.SqlClient;

          yield* sql`insert into sync_space (id, kind, role, version) values ('nb-lena', 'notebook', 'owner', 1)`;
          yield* sql`
            insert into base_row (space, tbl, id, version, data) values
              ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
              ('nb-lena', 'Grade', 'g-a', 1, ${grade("2026-09-10")}),
              ('nb-lena', 'Grade', 'g-c', 1, ${grade("2026-10-01")})
          `;
          yield* sql`insert into pending_row (space, tbl, id, data) values ('nb-lena', 'Grade', 'g-b', ${grade("2026-11-05")})`;
        }),
      ),
      { suspendOnWaiting: true },
    );

    // The first screen that shows after a start already holds the notebook. One drawn while it is
    // still being read would tell her that she has no courses.
    const first = yield* AtomRegistry.toStream(registry, GradesState.screen(accountId)).pipe(
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.map(Option.flatten),
    );

    expect(Option.map(first, (shown) => Option.isSome(shown.reading))).toEqual(Option.some(true));

    const reading = GradesState.reading(accountId);
    registry.mount(reading);

    /** The grades' ids once the device reads `g-b` as waiting or not. */
    const ids = (waiting: boolean) =>
      AtomRegistry.toStream(registry, reading).pipe(
        Stream.map((result) =>
          AsyncResult.value(result).pipe(Option.flatten, Option.getOrUndefined),
        ),
        Stream.filter(
          (held) =>
            held?.grades.some((each) => each.id === "g-b" && each.waiting === waiting) === true,
        ),
        Stream.map((held) => held?.grades.map((each) => each.id)),
        Stream.runHead,
      );

    const saved = yield* ids(true);

    // What the server's confirmation does: the row moves from the outbox's rows to the base.
    yield* AtomRegistry.getResult(
      registry,
      runtime.atom(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`delete from pending_row where id = 'g-b'`;
          yield* sql`insert into base_row (space, tbl, id, version, data) values ('nb-lena', 'Grade', 'g-b', 2, ${grade("2026-11-05")})`;
          yield* Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
            reactivity.invalidate(["Grade"]),
          );
        }),
      ),
      { suspendOnWaiting: true },
    );

    expect(saved).toEqual(Option.some(["g-a", "g-b", "g-c"]));
    expect(yield* ids(false)).toEqual(saved);
  }).pipe(Effect.scoped),
);

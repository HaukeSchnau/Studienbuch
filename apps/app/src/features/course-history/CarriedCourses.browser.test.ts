import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AbsencesState } from "../absences/AbsencesState.ts";
import { GradesState } from "../grades/GradesState.ts";
import type { HomeworkInput } from "../homework/HomeworkInput.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";

const accountId = "carried-courses-lena";

interface Taken {
  readonly enrollments: ReadonlyArray<HomeworkInput.Chosen>;
  readonly carried: ReadonlyArray<HomeworkInput.Chosen>;
}

const date = Schema.decodeSync(CivilTime.PlainDate);

/** Lena chose Mathematik for the winter, and the school's offerings for the summer aren't here yet. */
const seed = Effect.gen(function* () {
  yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version) values
      ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1)
  `;
  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
      ('demo', 'Course', 'ma', 1, '{"name":"MA-1"}'),
      ('demo', 'Term', 'winter', 1, '{"schoolYearId":"y","name":"Winter","dates":{"start":"2026-08-01","end":"2027-01-31"}}'),
      ('demo', 'Term', 'summer', 1, '{"schoolYearId":"y","name":"Sommer","dates":{"start":"2027-02-01","end":"2027-07-31"}}'),
      ('nb-lena', 'Enrollment', 'winter', 1, '{"termId":"winter","gradeLevel":11,"courseIds":["ma"]}')
  `;
});

const offered = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('demo', 'CourseOffering', 'ma@summer', 2, '{"courseId":"ma","termId":"summer","gradeLevels":[11],"classIds":[],"groupKey":"ma"}')
  `;
  yield* Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
    reactivity.invalidate(["CourseOffering"]),
  );
});

/** The server deletes the year's Kurswahlen, and the notebook's copy of the winter's stays. */
const yearOver = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from base_row where tbl = 'Enrollment'`;
  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('nb-lena', 'CourseHistory', 'course-history', 3, '{"enrollments":[{"termId":"winter","gradeLevel":11,"courseIds":["ma"]}]}')
  `;
  yield* Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
    reactivity.invalidate(["Enrollment", "CourseHistory"]),
  );
});

it.effect(
  "homework, Fehlzeiten and Noten take the last courses once the new ones are offered",
  () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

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
        effect: Effect.Effect<
          A,
          E,
          SyncClient.Service | SqlClient.SqlClient | Reactivity.Reactivity
        >,
      ) => AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

      yield* onEngine(seed);

      const coursesOf = ({ carried }: Taken) => carried.flatMap(({ courseIds }) => courseIds);

      const screens = [
        Atom.make((get) =>
          get(HomeworkState.reading(accountId)).pipe(
            AsyncResult.value,
            Option.flatten,
            Option.map((held) =>
              HomeworkState.choices(held, date("2027-02-03")).map(({ id }) => id),
            ),
          ),
        ),
        Atom.make((get) =>
          get(AbsencesState.reading(accountId)).pipe(
            AsyncResult.value,
            Option.flatten,
            Option.map(coursesOf),
          ),
        ),
        Atom.make((get) =>
          get(GradesState.reading(accountId)).pipe(
            AsyncResult.value,
            Option.flatten,
            Option.map(coursesOf),
          ),
        ),
      ];

      /** The courses each screen takes for February, once `ready` holds for them. */
      const february = (ready: (courses: ReadonlyArray<string>) => boolean) =>
        Effect.forEach(
          screens,
          (screen) =>
            AtomRegistry.toStream(registry, screen).pipe(
              Stream.filter(Option.exists(ready)),
              Stream.runHead,
              Effect.map(Option.flatten),
            ),
          { concurrency: "unbounded" },
        );

      expect(yield* february(() => true)).toEqual([[], [], []].map(Option.some));

      yield* onEngine(offered);

      expect(yield* february((courses) => courses.length > 0)).toEqual(
        [["ma"], ["ma"], ["ma"]].map(Option.some),
      );

      yield* onEngine(yearOver);

      const byCopy = <A extends Taken, E>(
        reading: Atom.Atom<AsyncResult.AsyncResult<Option.Option<A>, E>>,
      ) =>
        AtomRegistry.toStream(registry, reading).pipe(
          Stream.map((result) => Option.flatten(AsyncResult.value(result))),
          Stream.filter(Option.exists(({ enrollments }) => enrollments.length === 0)),
          Stream.runHead,
          Effect.map((held) => Option.map(Option.flatten(held), coursesOf)),
        );

      expect([
        yield* byCopy(AbsencesState.reading(accountId)),
        yield* byCopy(GradesState.reading(accountId)),
      ]).toEqual([["ma"], ["ma"]].map(Option.some));
    }).pipe(Effect.scoped),
);

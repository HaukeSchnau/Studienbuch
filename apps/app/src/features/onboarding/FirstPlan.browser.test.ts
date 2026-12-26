import { assert, it, vi } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import type { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { FirstPlan } from "./FirstPlan.ts";

const today = Schema.decodeSync(CivilTime.PlainDate)("2026-11-18");

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** At noon in Berlin. */
const noon = Date.UTC(2026, 10, 18, 11);

type Rows = ReadonlyArray<AccountEngineTesting.Pulled>;

/** The school with one Halbjahr, in which Lena takes Mathematik. */
const school: Rows = [
  ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
  [
    "demo",
    "Term",
    "winter",
    { schoolYearId: "y", name: "Winter", dates: { start: "2026-08-01", end: "2027-01-31" } },
  ],
];

const chosen: Rows = [
  ["nb-lena", "Enrollment", "winter", { termId: "winter", gradeLevel: 11, courseIds: ["ma"] }],
];

const stand = (coveredUntil: string): Rows => [
  ["demo", "ImportStatus", "demo", { observedAt: "2026-11-18T06:00:00.000Z", coveredUntil }],
];

const holidays: Rows = [
  [
    "demo",
    "Closure",
    "ferien",
    { name: "Ferien", dates: [{ start: "2026-11-16", end: "2026-11-20" }] },
  ],
];

const lesson = (date: string, course = "ma"): Rows => [
  [
    course,
    "Lesson",
    `${course}-${date}`,
    {
      courseId: course,
      date,
      start: 28_800_000,
      end: 34_200_000,
      teacherIds: [],
      roomIds: [],
      status: "Regular",
    },
  ],
];

/** Lena's device, offline, with the school's space whole or still arriving. */
const device = Effect.fnUntraced(function* (account: string, rows: Rows, whole: boolean) {
  const engine = yield* AccountEngineTesting.offline(account, rows);
  const runtime = Atom.runtime(AccountEngine.app(account));

  const onEngine = <A, E>(
    effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient | Reactivity.Reactivity>,
  ) => engine.result(runtime.atom(effect));

  if (whole) {
    yield* onEngine(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`update sync_space set synced_at = 0, first_synced_at = 0`,
      ),
    );
  }

  return { ...engine, onEngine };
});

it.effect.each<{
  readonly name: string;
  readonly rows: Rows;
  readonly whole?: boolean;
  readonly expected: FirstPlan.State;
}>([
  {
    name: "a lesson to come",
    rows: [...chosen, ...stand("2026-11-20"), ...lesson("2026-11-19")],
    expected: "Here",
  },
  {
    name: "holidays, with a lesson after them",
    rows: [...chosen, ...stand("2026-11-27"), ...holidays, ...lesson("2026-11-23")],
    expected: "Here",
  },
  { name: "the school's rows whole, and no Stand among them", rows: chosen, expected: "Missing" },
  { name: "no Halbjahr's courses and no Stand", rows: [], expected: "Missing" },
  {
    name: "the school's rows still arriving",
    rows: chosen,
    whole: false,
    expected: "Unknown",
  },
  {
    name: "a Stand, and the lessons on their way",
    rows: [...chosen, ...stand("2026-11-20")],
    expected: "Unknown",
  },
  {
    name: "a Stand, and no lesson before the holidays end",
    rows: [...chosen, ...stand("2026-11-20"), ...holidays],
    expected: "Unknown",
  },
  {
    name: "a Stand, and lessons only of courses Lena doesn't take",
    rows: [...chosen, ...stand("2026-11-20"), ...lesson("2026-11-19", "ku")],
    expected: "Unknown",
  },
  { name: "a Stand, and no Halbjahr's courses", rows: stand("2026-11-20"), expected: "Unknown" },
])("$name: $expected", ({ name, rows, whole = true, expected }) =>
  Effect.gen(function* () {
    const { onEngine } = yield* device(`first-plan ${name}`, [...school, ...rows], whole);
    const held = yield* onEngine(FirstPlan.query.run(CivilTime.format(today)));

    assert.deepStrictEqual(
      Option.map(held, (each) => FirstPlan.on(each, today)),
      Option.some(expected),
    );
  }).pipe(Effect.scoped),
);

/** The device pulls Mathematik's next lesson. */
const pulls = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const reactivity = yield* Reactivity.Reactivity;
  const [[space, table, id, data] = ["", "", "", {}]] = lesson("2026-11-19");

  yield* reactivity.mutation(
    [table],
    sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, 1, ${json(data)})
    `,
  );
});

const loses = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const reactivity = yield* Reactivity.Reactivity;

  yield* reactivity.mutation(["Lesson"], sql`delete from base_row where tbl = 'Lesson'`);
});

it.effect.each<{
  readonly name: string;
  readonly late: boolean;
  readonly expected: FirstPlan.State;
}>([
  { name: "lessons that arrive in time", late: false, expected: "Here" },
  { name: "lessons that arrive too late", late: true, expected: "Unknown" },
])("the end answers once, for $name", ({ name, late, expected }) =>
  Effect.gen(function* () {
    // Without fake timers, this fakes only `Date`, which the device's clock reads.
    vi.setSystemTime(noon);
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

    const account = `first-plan ${name}`;

    const { registry, onEngine } = yield* device(
      account,
      [...school, ...chosen, ...stand("2026-11-20")],
      true,
    );

    const answer = FirstPlan.answer(account);
    registry.mount(answer);

    const answered = AtomRegistry.getResult(registry, answer);

    if (!late) yield* onEngine(pulls);
    const first = yield* TestClock.withLive(answered);

    // What the device learns after that changes nothing.
    yield* onEngine(late ? pulls : loses);
    yield* onEngine(FirstPlan.query.run(CivilTime.format(today)));

    assert.deepStrictEqual([first, yield* answered], [expected, expected]);
  }).pipe(Effect.scoped),
);

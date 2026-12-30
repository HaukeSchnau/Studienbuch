import { assert, it } from "@effect/vitest";
import { Course, CourseHistory, Enrollment, Notebook, School, Term } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { NextTermPlan } from "../course-history/NextTermPlan.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { TermChangeState } from "./TermChangeState.ts";

const accountId = "term-change-lena";
const notebook = Notebook.Id.make("nb-lena");
const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The year is over on Lena's device, and she never answered for its summer. */
const seed = Effect.gen(function* () {
  yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version) values
      ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1)
  `;

  const rows = [
    ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
    [
      "demo",
      "Term",
      "summer",
      { schoolYearId: "y", name: "Sommer", dates: { start: "2027-02-01", end: "2027-07-31" } },
    ],
    [
      "demo",
      "CourseOffering",
      "ma@summer",
      { courseId: "ma", termId: "summer", gradeLevels: [11], classIds: [], groupKey: "ma" },
    ],
    [
      "demo",
      "ImportStatus",
      "demo",
      { observedAt: "2027-08-02T05:00:00.000Z", coveredUntil: "2027-08-31" },
    ],
  ] as const;

  for (const [space, table, id, data] of rows) {
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, 1, ${json(data)})
    `;
  }
});

const summer: Enrollment.Row = {
  termId: Term.Id.make("summer"),
  gradeLevel: 11,
  courseIds: [Course.Id.make("ma")],
};

/** Lena's engine with {@link seed}, on a public computer, so it keeps its data in memory. */
const engine = Effect.gen(function* () {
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

  const onEngine = <A, E>(effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient>) =>
    AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

  yield* onEngine(seed);

  return { registry, onEngine };
});

/** The app acts on a pull `ago` milliseconds old. */
const act = Effect.fnUntraced(function* (
  owed: Pick<TermChangeState.Owed, "kurswahl" | "ended">,
  {
    ago = 0,
    connection = "online" as const,
    unlocked = true,
  }: {
    readonly ago?: number;
    readonly connection?: "online" | "offline";
    readonly unlocked?: boolean;
  } = {},
) {
  const sync = yield* SyncClient.Service;
  const now = yield* Clock.currentTimeMillis;

  const connected = SyncClient.Service.of({
    ...sync,
    status: {
      ...sync.status,
      get: Effect.map(sync.status.get, (status) => ({ ...status, connection })),
    },
  });

  yield* TermChangeState.write({ notebook, syncedAt: now - ago, ...owed }, unlocked).pipe(
    Effect.provideService(SyncClient.Service, connected),
  );
});

/** The import's Stand on the device. */
const stand = (observedAt: string, coveredUntil: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      update base_row set data = ${json({ observedAt, coveredUntil })} where tbl = 'ImportStatus'
    `,
  );

// The save waited on this device while the student chose elsewhere. It runs again on that answer, on the
// server and here, so the screens show the answer, and nothing says that a change was refused.
it.effect("a late save of its own leaves the answer from another device, without a word", () =>
  Effect.gen(function* () {
    const { onEngine } = yield* engine;

    const seen = yield* onEngine(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const answer = { termId: "summer", gradeLevel: 11, courseIds: ["mu"] };

        yield* stand("2027-02-17T05:00:00.000Z", "2027-03-16");
        yield* sql`
          insert into base_row (space, tbl, id, version, data)
          values ('nb-lena', 'Enrollment', 'summer', 2, ${json(answer)})
        `;
        yield* act({ kurswahl: Option.some(summer), ended: [] });

        const held = yield* OnboardingState.query.run();

        return {
          courses: held._tag === "Ready" ? held.school.enrollments.map((row) => row.courseIds) : [],
          refused: (yield* SyncClient.refusals.run()).length,
        };
      }),
    );

    assert.deepStrictEqual(seen, { courses: [[Course.Id.make("mu")]], refused: 0 });
  }).pipe(Effect.scoped),
);

const ended = Schema.encodeSync(Enrollment.carry.refusal)(
  Enrollment.TermEnded.make({ termId: summer.termId }),
);

// The import may change what the Halbjahr offers, and another save is owed then.
it.effect("doesn't repeat or tell of a save the server refused, and makes the next one", () =>
  Effect.gen(function* () {
    const { onEngine } = yield* engine;

    const waiting = Effect.map(SyncClient.pending.run(), (commands) =>
      commands.map(({ name }) => name),
    );

    const refuse = (courseIds: ReadonlyArray<string>) =>
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`
          insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
          values ('c', ${courseIds.length}, ${Enrollment.carry.name}, 1,
            ${json({ notebook, ...summer, classId: null, courseIds })}, 0, ${json(ended)})
        `,
      );

    const seen = yield* onEngine(
      Effect.gen(function* () {
        yield* stand("2027-02-17T05:00:00.000Z", "2027-03-16");
        yield* refuse(["ma"]);
        yield* act({ kurswahl: Option.some(summer), ended: [] });
        const repeated = yield* waiting;
        const { count, refusals } = yield* AccountEngine.onlyHere.run();

        const sql = yield* SqlClient.SqlClient;
        yield* sql`delete from sync_rejected_command`;
        yield* refuse(["ma", "old"]);
        yield* act({ kurswahl: Option.some(summer), ended: [] });

        return { repeated, count, refusals, next: yield* waiting };
      }),
    );

    assert.deepStrictEqual(seen, {
      repeated: [],
      count: 0,
      refusals: [],
      next: [Enrollment.carry.name],
    });
  }).pipe(Effect.scoped),
);

it.effect("a waiting save of its own is nothing the question before a sign-out counts", () =>
  Effect.gen(function* () {
    const { onEngine } = yield* engine;

    const seen = yield* onEngine(
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;

        yield* stand("2027-02-17T05:00:00.000Z", "2027-03-16");
        const nothing = yield* AccountEngine.onlyHere.run();

        yield* act({ kurswahl: Option.some(summer), ended: [] });
        const own = yield* AccountEngine.onlyHere.run();

        yield* sync.mutate(Enrollment.set, { notebook, ...summer });
        const { count } = yield* AccountEngine.onlyHere.run();

        return {
          waiting: (yield* SyncClient.pending.run()).length,
          own: own.count,
          asks: AccountEngine.moreThan(own, nothing),
          count,
        };
      }),
    );

    assert.deepStrictEqual(seen, { waiting: 2, own: 0, asks: false, count: 1 });
  }).pipe(Effect.scoped),
);

it.effect(
  "saves by itself only while connected and right after a pull, and notes with the key",
  () =>
    Effect.gen(function* () {
      const { onEngine } = yield* engine;

      /** The commands that wait after the app acted. */
      const after = (...args: Parameters<typeof act>) =>
        onEngine(
          Effect.andThen(
            act(...args),
            Effect.map(SyncClient.pending.run(), (commands) => commands.map(({ name }) => name)),
          ),
        );

      // The Halbjahr runs, and its two school weeks are over.
      yield* onEngine(stand("2027-02-17T05:00:00.000Z", "2027-03-16"));

      const unanswered = { kurswahl: Option.some(summer), ended: [] };

      assert.deepStrictEqual(yield* after(unanswered, { connection: "offline" }), []);
      assert.deepStrictEqual(yield* after(unanswered, { ago: 120_000 }), []);
      // The Kurswahl is readable, so it needs no key.
      assert.deepStrictEqual(yield* after(unanswered, { unlocked: false }), [
        Enrollment.carry.name,
      ]);

      // Next year's August, without that answer.
      yield* onEngine(
        Effect.flatMap(SqlClient.SqlClient, (sql) =>
          Effect.andThen(
            sql`delete from sync_outbox`,
            Effect.andThen(
              sql`delete from pending_row`,
              sql`
              update base_row set data = ${json({ observedAt: "2027-08-02T05:00:00.000Z", coveredUntil: "2027-08-31" })}
              where tbl = 'ImportStatus'
            `,
            ),
          ),
        ),
      );

      const ended = { kurswahl: Option.none(), ended: [summer] };

      assert.deepStrictEqual(yield* after(ended, { connection: "offline" }), []);
      assert.deepStrictEqual(yield* after(ended, { ago: 120_000 }), []);
      assert.deepStrictEqual(yield* after(ended, { unlocked: false }), []);
      assert.deepStrictEqual(yield* after(ended), [CourseHistory.note.name]);
      // The next pull finds it noted already.
      assert.deepStrictEqual(yield* after({ kurswahl: Option.none(), ended: [] }), [
        CourseHistory.note.name,
      ]);
    }).pipe(Effect.scoped),
);

it("owes nothing until a pull is over, as the school's plan may come after the notebook", () => {
  const syncedAt = DateTime.makeUnsafe("2027-08-02T05:00:00.000Z");

  const reading = Onboarding.Reading.Ready({
    snapshot: {
      id: notebook,
      schoolName: "Demo-Gymnasium",
      profile: {},
      refused: Option.none(),
      examSubjects: new Map(),
      term: Option.none(),
      asked: Option.none(),
      ahead: Option.none(),
      refusedAhead: Option.none(),
    },
  });

  const owes = (pulling: boolean, ago = 0) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [
          DeviceStatus.now(accountId),
          Option.some(School.now(undefined, DateTime.toEpochMillis(syncedAt) + ago)),
        ],
        [DeviceStatus.pulling(accountId), AsyncResult.success(pulling)],
        [
          DeviceStatus.spaces(accountId),
          AsyncResult.success([{ id: notebook, kind: Notebook.Space.name, syncedAt }]),
        ],
        [OnboardingState.reading(accountId), AsyncResult.success(reading)],
        [OnboardingState.ended(accountId), [summer]],
        [NextTermPlan.reading(accountId), AsyncResult.success(NextTermPlan.none)],
        [TermChangeState.shown(accountId), AsyncResult.success({})],
      ],
    });

    const owed = registry.get(TermChangeState.owed(accountId));

    registry.dispose();

    return Option.map(owed, ({ ended }) => ended);
  };

  assert.deepStrictEqual(owes(true), Option.none());
  assert.deepStrictEqual(owes(false), Option.some([summer]));
  // A start before its own pull.
  assert.deepStrictEqual(owes(false, 120_000), Option.none());
});

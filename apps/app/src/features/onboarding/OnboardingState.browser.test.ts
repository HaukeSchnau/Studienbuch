import { assert, it, vi } from "@effect/vitest";
import {
  Course,
  CourseHistory,
  Enrollment,
  Notebook,
  NotebookProfile,
  SchoolClass,
  Term,
} from "@stu/core";
import { Sync } from "@stu/sync";
import { SyncClient } from "@stu/sync/client";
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
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { AccountState } from "../account/AccountState.ts";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingState } from "./OnboardingState.ts";

// An app left open across a term's end, offline: the school's midnight brings the course step
// back with last term's choice, and the answer waits in the outbox.

const accountId = "term-change-lena";

const notebook = Notebook.Id.make("nb-lena");

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The notebook and its school, pulled. Lena chose Kunst in the first Halbjahr. Both halves offer Mathe to grade 9, and Kunst or Musik. */
const seed = Effect.gen(function* () {
  yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version, synced_at, first_synced_at) values
      ('nb-lena', 'notebook', 'owner', 1, 0, 0), ('demo', 'school', 'reader', 1, 0, 0)
  `;

  const offerings = ["2026-1", "2026-2"].flatMap((term) => [
    [`ma-${term}`, { courseId: "ma", termId: term, gradeLevels: [9], classIds: [] }],
    ...["ku", "mu"].map((course) => [
      `${course}-${term}`,
      { courseId: course, termId: term, gradeLevels: [9], classIds: [], groupKey: "ku-mu" },
    ]),
  ]);

  const rows = [
    ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
    ["demo", "SchoolClass", "9a", { schoolYearId: "2026", name: "9a", gradeLevel: 9 }],
    ["demo", "SchoolClass", "9b", { schoolYearId: "2026", name: "9b", gradeLevel: 9 }],
    ...[
      ["2026-1", "2026-08-01", "2027-01-31"],
      ["2026-2", "2027-02-01", "2027-07-31"],
    ].map(([id = "", start, end]) => [
      "demo",
      "Term",
      id,
      { schoolYearId: "2026", name: id, dates: { start, end } },
    ]),
    ...offerings.map(([id, row]) => ["demo", "CourseOffering", id, row]),
    // The summer's plan holds no lesson of the winter's courses, so nothing goes on by itself.
    ["demo", "Subject", "ma", { name: "Mathematik", shortName: "MA" }],
    ["demo", "Subject", "ku", { name: "Kunst", shortName: "KU" }],
    ["demo", "Course", "ma", { name: "MA", subjectId: "ma" }],
    ["demo", "Course", "ku", { name: "KU", subjectId: "ku" }],
    [
      "demo",
      "ImportStatus",
      "demo",
      { observedAt: "2027-01-29T06:00:00.000Z", coveredUntil: "2027-02-28" },
    ],
    [
      "nb-lena",
      "Enrollment",
      "2026-1",
      { termId: "2026-1", gradeLevel: 9, classId: "9b", courseIds: ["ku", "ma"] },
    ],
  ] as const;

  for (const [space, table, id, data] of rows) {
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, 1, ${json(data)})
    `;
  }
});

/** Lena's name, written on this device. */
const named = Effect.flatMap(SyncClient.Service, (sync) =>
  sync.mutate(NotebookProfile.set, { notebook, displayName: lena, adult: false }),
);

it("drops a draft given for another term, keeping name and age only for an unfinished first start", () => {
  const winter: OnboardingState.Draft = {
    ...OnboardingState.emptyDraft,
    name: "Lena B.",
    adult: true,
    step: "courses",
    gradeLevel: 9,
    chosen: ["mu"],
    termId: "2026-1",
  };

  const on = (term: string, displayName?: string) =>
    OnboardingState.draftFor(winter, {
      term: Option.some({ id: term }),
      profile: displayName === undefined ? {} : { displayName, adult: false },
    });

  assert.deepStrictEqual(
    [on("2026-1", "Lena"), on("2026-2", "Lena"), on("2026-2")],
    [
      winter,
      { ...OnboardingState.emptyDraft, termId: "2026-2" },
      { ...OnboardingState.emptyDraft, name: "Lena B.", adult: true, termId: "2026-2" },
    ],
  );
});

/** Lena's engine, signed in on a public computer, so it keeps its data in memory. */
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

  const onEngine = <A, E>(
    effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient | Reactivity.Reactivity>,
  ) => AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

  return { registry, onEngine };
});

// A card sign-in can open the notebook's key before the first pull lands, or pull the notebook
// before its key opens it. Until the device holds its rows open, it can't tell the first start
// whether the student has a school and a name.
it.effect("waits until the device can tell whether the student has a school and a name", () =>
  Effect.gen(function* () {
    const { onEngine } = yield* engine;

    // A new atom each time, as the registry keeps an atom's first result.
    const held = () =>
      onEngine(
        Effect.map(OnboardingState.query.run(), (now) =>
          now._tag === "Waiting" ? { waitsForSchool: now.school } : now._tag,
        ),
      );

    const sql = <A>(statement: (sql: SqlClient.SqlClient) => Effect.Effect<A, SqlError.SqlError>) =>
      onEngine(Effect.flatMap(SqlClient.SqlClient, statement));

    yield* onEngine(Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true)));
    const beforePull = yield* held();

    // A pull listed no spaces: the account has no school yet.
    yield* sql((sql) => sql`update sync_meta set sync_epoch = 'epoch' where id = 1`);
    const noSpaces = yield* held();

    // The first page lists the notebook before it brings its rows.
    yield* sql(
      (sql) =>
        sql`insert into sync_space (id, kind, role) values (${notebook}, 'notebook', 'owner')`,
    );
    const listed = yield* held();

    yield* sql((sql) => sql`delete from sync_space`);
    yield* onEngine(seed);
    const pulled = yield* held();

    yield* sql(
      (sql) => sql`
        insert into sync_sealed_row (space, id, version, tbl, envelope, ct)
        values (${notebook}, ${Sync.idIn(NotebookProfile.Row, notebook)}, 1, null, ${"{}"},
          ${new Uint8Array(16)})
      `,
    );
    const sealed = yield* held();

    assert.deepStrictEqual(
      { beforePull, noSpaces, listed, pulled, sealed },
      {
        beforePull: { waitsForSchool: true },
        noSpaces: "NoSchool",
        listed: { waitsForSchool: true },
        pulled: "Ready",
        sealed: { waitsForSchool: false },
      },
    );
  }).pipe(Effect.scoped),
);

const termOf = (reading: Onboarding.Reading) =>
  reading._tag === "Ready" ? Option.getOrUndefined(reading.snapshot.term) : undefined;

it.effect(
  "an app open across a term's end asks for the new term's courses at the school's midnight",
  () =>
    Effect.gen(function* () {
      // Without fake timers, this fakes only `Date`, which the device's clock reads: 23:59:59.5 in
      // Berlin, and it stays there until the test moves it.
      vi.setSystemTime(Date.UTC(2027, 0, 31, 22, 59, 59, 500));
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

      const { registry, onEngine } = yield* engine;

      yield* onEngine(Effect.andThen(seed, named));

      const reading = OnboardingState.reading(accountId);
      registry.mount(reading);
      registry.mount(OnboardingState.finish(accountId));

      const until = (shown: (now: Onboarding.Reading) => boolean) =>
        AtomRegistry.toStreamResult(registry, reading).pipe(
          Stream.filter(shown),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );

      const before = yield* until(
        (now) => now._tag === "Ready" && now.snapshot.profile.displayName === lena,
      );

      assert.deepStrictEqual([termOf(before)?.id, Onboarding.next(before)], ["2026-1", "done"]);

      vi.setSystemTime(Date.UTC(2027, 0, 31, 23, 0, 0, 500));

      const after = yield* until((now) => Onboarding.next(now) === "courses");
      const summer = termOf(after);

      assert.isDefined(summer);
      assert.strictEqual(summer.id, "2026-2");

      // The step starts from last term's Jahrgang and Klasse, without Kunst, which has no lesson now.
      const earlier = Option.getOrThrow(Onboarding.earlier(summer));
      const classId = Option.fromNullishOr(earlier.classId);
      const chooser = Onboarding.chooser(summer, earlier.gradeLevel, classId);
      const chosen = Onboarding.startingChoice(summer, chooser);

      assert.deepStrictEqual([earlier.gradeLevel, chooser.classId], [9, SchoolClass.Id.make("9b")]);
      assert.deepStrictEqual([...chosen], []);

      // A winter draft another device's finish left behind. The summer step shows without it, and
      // "Fertig" without an edit doesn't save, so its tag stays winter.
      const draft = OnboardingState.draft(accountId);
      registry.mount(draft);
      yield* AtomRegistry.getResult(registry, draft);

      registry.set(draft, {
        ...OnboardingState.emptyDraft,
        name: "Lena B.",
        adult: true,
        step: "courses",
        termId: "2026-1",
      });

      // "Fertig", still offline: the choice waits for the server beside the first start's name, which
      // isn't written a second time.
      registry.set(OnboardingState.finish(accountId), {
        notebook,
        profile: Option.none(),
        choice: Option.some({
          notebook,
          ...chooser,
          courseIds: Enrollment.courses(summer.offerings, chooser, chosen),
        }),
        refused: Option.none(),
        open: () => true,
      });

      yield* AtomRegistry.getResult(registry, OnboardingState.finish(accountId), {
        suspendOnWaiting: true,
      });

      assert.strictEqual(Onboarding.next(yield* AtomRegistry.getResult(registry, reading)), "done");
      assert.deepStrictEqual(
        yield* AtomRegistry.getResult(registry, draft),
        OnboardingState.emptyDraft,
        "an earlier term's draft goes",
      );

      const waiting = yield* onEngine(SyncClient.pending.run());

      assert.deepStrictEqual(
        waiting.map((command) => command.name),
        [NotebookProfile.set.name, Enrollment.set.name],
      );
    }).pipe(Effect.scoped),
);

/** A school with a term that had ended when it was last read, and one that hadn't. */
const pulled: ReadonlyArray<AccountEngineTesting.Pulled> = [
  ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
  [
    "demo",
    "ImportStatus",
    "demo",
    { observedAt: "2026-11-05T08:00:00.000Z", coveredUntil: "2026-11-20" },
  ],
  ["demo", "SchoolClass", "9a", { schoolYearId: "2020", name: "9a", gradeLevel: 9 }],
  ...[
    ["ended", "2020-08-01", "2021-01-31"],
    ["open", "2021-02-01", "2999-07-31"],
  ].flatMap(([id = "", start, end]): ReadonlyArray<AccountEngineTesting.Pulled> => [
    ["demo", "Term", id, { schoolYearId: "2020", name: id, dates: { start, end } }],
    [
      "demo",
      "CourseOffering",
      `ma-${id}`,
      { courseId: "ma", termId: id, gradeLevels: [9], classIds: [] },
    ],
  ]),
];

const courses = {
  gradeLevel: 9,
  classId: SchoolClass.Id.make("9a"),
  courseIds: [Course.Id.make("ma")],
} as const;

/** What `useIsOpen` answers once the sheet has gone. */
// The first start keeps its step before anything is answered. Once another device finished it, no step
// shows this device's answers again, and "Abmelden" would ask about them for good.
it.effect("the first start's answers count at sign-out until some device finished it", () =>
  Effect.gen(function* () {
    vi.setSystemTime(Date.UTC(2026, 11, 26, 12));
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

    const { registry, onEngine } = yield* engine;
    yield* onEngine(seed);

    const draft = OnboardingState.draft(accountId);
    registry.mount(draft);
    registry.mount(OnboardingState.dropOutlived(accountId));

    const loses = (count: number) =>
      AtomRegistry.toStreamResult(registry, AccountState.unsent(accountId)).pipe(
        Stream.filter(({ drafts }) => drafts.length === count),
        Stream.runHead,
      );

    registry.mount(AccountState.unsent(accountId));
    yield* AtomRegistry.getResult(registry, draft);

    const step = { ...OnboardingState.emptyDraft, step: "who" as const, termId: "2026-1" };
    registry.set(draft, step);

    yield* onEngine(
      Effect.flatMap(SqlClient.SqlClient, (sql) => sql`select id from effect_key_value_store`).pipe(
        Effect.repeat({ until: (rows) => rows.length > 0 }),
      ),
    );
    yield* loses(0);

    registry.set(draft, { ...step, name: "Lena" });
    yield* loses(1);

    yield* onEngine(named);
    yield* loses(0);

    assert.deepStrictEqual(
      yield* AtomRegistry.getResult(registry, draft),
      OnboardingState.emptyDraft,
    );
  }).pipe(Effect.scoped),
);

// While a course's lessons still arrive, nobody can tell yet whether the courses go on, and the step
// gives way for a moment. What the student picked there stays.
it.effect("a course choice under way outlasts lessons that are still arriving", () =>
  Effect.gen(function* () {
    vi.setSystemTime(Date.UTC(2027, 1, 10, 12));
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

    const { registry, onEngine } = yield* engine;
    yield* onEngine(Effect.andThen(seed, named));

    const reading = OnboardingState.reading(accountId);
    const draft = OnboardingState.draft(accountId);
    registry.mount(reading);
    registry.mount(draft);
    registry.mount(OnboardingState.dropOutlived(accountId));

    const until = (step: Onboarding.Step) =>
      AtomRegistry.toStreamResult(registry, reading).pipe(
        Stream.filter((now) => now._tag === "Ready" && Onboarding.next(now) === step),
        Stream.runHead,
      );

    const spaces = (
      change: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>,
    ) =>
      onEngine(
        Effect.andThen(
          Effect.flatMap(SqlClient.SqlClient, change),
          Reactivity.invalidate([SyncClient.keys.spaces]),
        ),
      );

    yield* until("courses");
    yield* AtomRegistry.getResult(registry, draft);

    const chosen: OnboardingState.Draft = {
      ...OnboardingState.emptyDraft,
      step: "courses",
      gradeLevel: 9,
      classId: "9b",
      chosen: ["mu"],
      termId: "2026-2",
    };

    registry.set(draft, chosen);

    yield* spaces(
      (sql) =>
        sql`insert into sync_space (id, kind, role) values ('course-ku', 'course', 'reader')`,
    );
    yield* until("done");
    yield* spaces((sql) => sql`delete from sync_space where id = 'course-ku'`);
    yield* until("courses");

    assert.deepStrictEqual(yield* AtomRegistry.getResult(registry, draft), chosen);
  }).pipe(Effect.scoped),
);

const gone = () => false;

const closing: ReadonlyArray<
  readonly [
    change: string,
    press: (accountId: string, engine: AccountEngineTesting.Offline) => void,
  ]
> = [
  [
    Enrollment.set.name,
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.edit(id), {
        open: gone,
        notebook,
        profile: Option.none(),
        choice: Option.some({ notebook, termId: Term.Id.make("open"), ...courses }),
        refused: Option.none(),
      }),
  ],
  [
    CourseHistory.record.name,
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.record(id), {
        termId: "ended",
        choice: Option.some({ notebook, termId: Term.Id.make("ended"), ...courses }),
        open: gone,
      }),
  ],
  [
    CourseHistory.remove.name,
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.removePast(id), {
        notebook,
        termId: Term.Id.make("ended"),
        open: gone,
      }),
  ],
];

// The steps can be left right after the press, and the student believes it was saved.
it.effect.each(closing)("%s is kept when its screen closes with the press", ([change, press]) =>
  Effect.gen(function* () {
    const account = `steps-closed-${change}`;
    const steps = yield* AccountEngineTesting.offline(account, pulled);

    // The screen before the steps has read the notebook. It keeps reading, so its
    // first value is enough.
    steps.registry.mount(OnboardingState.reading(account));
    yield* AtomRegistry.getResult(steps.registry, OnboardingState.reading(account));

    press(account, steps);

    assert.deepStrictEqual(yield* steps.waitingAfter(1), [change]);
  }).pipe(Effect.scoped),
);

/** The year is over and its Kurswahlen are deleted: the winter's copy is left, and a grade in the summer. */
const yearOver: ReadonlyArray<AccountEngineTesting.Pulled> = [
  ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
  [
    "demo",
    "ImportStatus",
    "demo",
    { observedAt: "2021-10-05T08:00:00.000Z", coveredUntil: "2021-10-20" },
  ],
  ...[
    ["winter", "2020-08-01", "2021-01-31"],
    ["summer", "2021-02-01", "2021-07-31"],
  ].flatMap(([id = "", start, end]): ReadonlyArray<AccountEngineTesting.Pulled> => [
    ["demo", "Term", id, { schoolYearId: "2020", name: id, dates: { start, end } }],
    ...["ma", "ku"].map((course): AccountEngineTesting.Pulled => [
      "demo",
      "CourseOffering",
      `${course}-${id}`,
      { courseId: course, termId: id, gradeLevels: [9], classIds: [], groupKey: course },
    ]),
  ]),
  [
    "nb-lena",
    "CourseHistory",
    Sync.idIn(CourseHistory.Row, notebook),
    { enrollments: [{ termId: "winter", gradeLevel: 9, courseIds: ["ku", "ma"] }] },
  ],
];

const summerGrade: AccountEngineTesting.Pulled = [
  "nb-lena",
  "Grade",
  "5f1c1c0e-6f0b-4c52-9a53-0f4f3f1f0a01",
  { courseId: "ma", termId: "summer", kind: "Written", value: 2, date: "2021-03-10" },
];

const corrections: ReadonlyArray<
  readonly [name: string, press: (accountId: string, engine: AccountEngineTesting.Offline) => void]
> = [
  [
    "corrected",
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.record(id), {
        termId: "winter",
        choice: Option.some({
          notebook,
          termId: Term.Id.make("winter"),
          gradeLevel: 9,
          courseIds: [Course.Id.make("ku")],
        }),
        open: gone,
      }),
  ],
  [
    "removed",
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.removePast(id), {
        notebook,
        termId: Term.Id.make("winter"),
        open: gone,
      }),
  ],
];

// The summer was read with the winter's courses, so changing those would take its grades out of the Schnitt.
it.effect.each(corrections)(
  "a Halbjahr nobody answered for keeps its courses when the one before is %s",
  ([name, press]) =>
    Effect.gen(function* () {
      const summerAfter = Effect.fnUntraced(function* (
        account: string,
        rows: ReadonlyArray<AccountEngineTesting.Pulled>,
        changes: number,
      ) {
        const steps = yield* AccountEngineTesting.offline(account, rows);
        steps.registry.mount(OnboardingState.reading(account));
        yield* AtomRegistry.getResult(steps.registry, OnboardingState.reading(account));

        press(account, steps);
        const waiting = yield* steps.waitingAfter(changes);

        const held = yield* steps.result(
          Atom.runtime(AccountEngine.app(account)).atom(OnboardingState.query.run()),
        );

        return [
          waiting.length,
          Onboarding.steps(held, "summer").pipe(
            Option.flatMap(({ term }) => term),
            Option.flatMap(({ enrollment }) => enrollment),
            Option.map(({ courseIds }) => courseIds.join(" ")),
            Option.getOrUndefined,
          ),
        ];
      });

      assert.deepStrictEqual(
        [
          yield* summerAfter(`past-${name}-filed`, [...yearOver, summerGrade], 2),
          // Without an entry it may be from before the student used the app, and Noten goes on asking.
          yield* summerAfter(`past-${name}-empty`, yearOver, 1),
        ],
        [
          [2, "ku ma"],
          [1, undefined],
        ],
      );
    }).pipe(Effect.scoped),
);

const refusing: ReadonlyArray<
  readonly [
    change: string,
    reason: string,
    press: (accountId: string, engine: AccountEngineTesting.Offline) => void,
  ]
> = [
  [
    Enrollment.set.name,
    "Enrollment.CourseNotOffered",
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.edit(id), {
        open: gone,
        notebook,
        profile: Option.none(),
        choice: Option.some({
          notebook,
          termId: Term.Id.make("open"),
          ...courses,
          courseIds: [Course.Id.make("kunst")],
        }),
        refused: Option.none(),
      }),
  ],
  [
    CourseHistory.record.name,
    "CourseHistory.TermOpen",
    (id, { pressAndClose }) =>
      pressAndClose(OnboardingState.record(id), {
        termId: "open",
        choice: Option.some({ notebook, termId: Term.Id.make("open"), ...courses }),
        open: gone,
      }),
  ],
];

// Another device changed what the form was about, and its screen closed with the press: only the
// refused change's card can still tell the student.
it.effect.each(refusing)(
  "%s refused after its screen closed keeps its reason",
  ([change, reason, press]) =>
    Effect.gen(function* () {
      const account = `steps-refused-${change}`;
      const steps = yield* AccountEngineTesting.offline(account, pulled);

      steps.registry.mount(OnboardingState.reading(account));
      yield* AtomRegistry.getResult(steps.registry, OnboardingState.reading(account));

      press(account, steps);

      assert.deepStrictEqual(yield* steps.refused, [[change, reason]]);
      assert.deepStrictEqual(yield* steps.waiting, []);
    }).pipe(Effect.scoped),
);

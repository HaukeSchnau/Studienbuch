import { expect, it } from "@effect/vitest";
import { CivilTime, Course, ExamSubjects, Grade, Notebook, Subject, Term } from "@stu/core";
import { Sync } from "@stu/sync";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { PulledTesting } from "../../infra/runtime/PulledTesting.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import type { Gradebook } from "./Gradebook.ts";
import { GradeInput } from "./GradeInput.ts";
import { GradesState } from "./GradesState.ts";

const accountId = "grades-confirmed-lena";

const earlier = PulledTesting.entryId(1);

const saving = PulledTesting.entryId(2);

const later = PulledTesting.entryId(3);

const grade = (date: string) => ({
  courseId: "ma",
  termId: "2026-1",
  kind: "Written",
  value: 2,
  date,
});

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

          yield* PulledTesting.spaces({ "nb-lena": "notebook" });
          yield* PulledTesting.rows([
            ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
            ["nb-lena", "Grade", earlier, grade("2026-09-10")],
            ["nb-lena", "Grade", later, grade("2026-10-01")],
          ]);
          yield* PulledTesting.waiting([["nb-lena", "Grade", saving, grade("2026-11-05")]]);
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

    /** The grades' ids once the device reads `saving` as waiting or not. */
    const ids = (waiting: boolean) =>
      AtomRegistry.toStream(registry, reading).pipe(
        Stream.map((result) =>
          AsyncResult.value(result).pipe(Option.flatten, Option.getOrUndefined),
        ),
        Stream.filter(
          (held) =>
            held?.grades.some((each) => each.id === saving && each.waiting === waiting) === true,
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

          yield* sql`delete from pending_row where id = ${saving}`;
          yield* PulledTesting.rows([["nb-lena", "Grade", saving, grade("2026-11-05")]], 2);
          yield* Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
            reactivity.invalidate(["Grade"]),
          );
        }),
      ),
      { suspendOnWaiting: true },
    );

    expect(saved).toEqual(Option.some([earlier, saving, later]));
    expect(yield* ids(false)).toEqual(saved);
  }).pipe(Effect.scoped),
);

const notebook = Notebook.Id.make("nb-lena");
const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const date = Schema.decodeSync(CivilTime.PlainDate)("2026-11-05");
const stored = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";

/** Lena took Mathe in the term, which is her P1, and holds one grade in it. */
const pulled: ReadonlyArray<AccountEngineTesting.Pulled> = [
  ["demo", "School", "demo", { name: "Demo", timeZone: "Europe/Berlin", state: "DE-NI" }],
  [
    notebook,
    "Enrollment",
    "2026-1",
    { termId: "2026-1", gradeLevel: 13, classId: null, courseIds: ["ma"] },
  ],
  [
    notebook,
    "Grade",
    stored,
    { courseId: "ma", termId: "2026-1", kind: "Written", value: 9, date: "2026-09-10" },
  ],
  [notebook, "ExamSubjects", Sync.idIn(ExamSubjects.Row, notebook), { p1: "mathe" }],
];

const valid = { kind: "Written", value: 12, date, note: undefined, endOfTerm: undefined } as const;

/** What `useIsOpen` answers once the sheet has gone. */
const gone = () => false;

const closing: ReadonlyArray<
  readonly [
    change: string,
    press: (accountId: string, engine: AccountEngineTesting.Offline) => void,
  ]
> = [
  [
    Grade.enter.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.save(accountId), {
        open: gone,
        draft: "new-2026-1-ma",
        save: GradesState.Save.Create({
          notebook,
          id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
          courseId: Course.Id.make("ma"),
          termId: Term.Id.make("2026-1"),
          valid,
          scale: "Points",
          replaces: [],
          touched: { kind: "Written", value: 12 },
        }),
      }),
  ],
  [
    Grade.update.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.save(accountId), {
        open: gone,
        draft: stored,
        save: GradesState.Save.Update({
          notebook,
          id: stored,
          valid,
          current: { kind: "Written", value: 9, date, note: undefined, endOfTerm: false },
          touched: { value: 12 },
        }),
      }),
  ],
  [
    Grade.delete.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.remove(accountId), {
        notebook,
        seen: { id: stored, note: undefined },
        open: gone,
      }),
  ],
  [
    ExamSubjects.enterResult.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.enterExamResult(accountId), {
        open: gone,
        notebook,
        subjectId: "mathe",
        points: 11,
      }),
  ],
  [
    ExamSubjects.choose.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.markExamSubject(accountId), {
        notebook,
        subjectId: Subject.Id.make("deutsch"),
        examSubject: 2,
      }),
  ],
];

// Closing a sheet resets its action, and the student believes the press was saved.
it.effect.each(closing)("%s is kept when its screen closes with the press", ([change, press]) =>
  Effect.gen(function* () {
    const accountId = `grades-closed-${change}`;
    const engine = yield* AccountEngineTesting.offline(accountId, pulled);

    // The screen under the sheet has read the notebook. It keeps reading, so its
    // first value is enough.
    engine.registry.mount(GradesState.reading(accountId));
    yield* AtomRegistry.getResult(engine.registry, GradesState.reading(accountId));

    press(accountId, engine);

    expect(yield* engine.waiting).toEqual([change]);
  }).pipe(Effect.scoped),
);

// A draft left behind would stand in the sheet again, over the grade it was saved as.
it.effect("an edit saved as its sheet closes leaves no draft behind", () =>
  Effect.gen(function* () {
    const accountId = "grades-closed-draft";
    const engine = yield* AccountEngineTesting.offline(accountId, pulled);
    const draft = GradesState.draft({ accountId, key: stored });
    const touched = { value: 12 };

    engine.registry.mount(GradesState.reading(accountId));
    const leave = engine.registry.mount(draft);
    yield* engine.result(draft);
    engine.registry.set(draft, touched);

    engine.pressAndClose(GradesState.save(accountId), {
      open: gone,
      draft: stored,
      save: GradesState.Save.Update({
        notebook,
        id: stored,
        valid,
        current: { kind: "Written", value: 9, date, note: undefined, endOfTerm: false },
        touched,
      }),
    });
    leave();

    expect(yield* engine.waiting).toEqual([Grade.update.name]);

    // The sheet opened again.
    engine.registry.mount(draft);

    const emptied = yield* AtomRegistry.toStreamResult(engine.registry, draft).pipe(
      Stream.filter((held) => Object.keys(held).length === 0),
      Stream.runHead,
    );

    expect(emptied).toEqual(Option.some({}));
  }).pipe(Effect.scoped),
);

// The sheet stays open with what the student typed after the press. The saved note is their own.
it.effect("a note typed on after its save isn't measured against the text before it", () =>
  Effect.gen(function* () {
    const accountId = "grades-typed-on";
    const engine = yield* AccountEngineTesting.offline(accountId, pulled);
    const draft = GradesState.draft({ accountId, key: stored });
    const save = GradesState.save(accountId);

    engine.registry.mount(GradesState.reading(accountId));
    engine.registry.mount(draft);
    engine.registry.mount(save);
    yield* engine.result(draft);

    const touched = { note: "neu", base: { note: "alt" } };

    engine.registry.set(draft, { ...touched, note: "neu und mehr" });
    engine.registry.set(save, {
      open: () => true,
      draft: stored,
      save: GradesState.Save.Update({
        notebook,
        id: stored,
        valid: { ...valid, note: Grade.Note.make("neu") },
        current: { kind: "Written", value: 9, date, note: "alt", endOfTerm: false },
        touched,
      }),
    });

    expect((yield* engine.result(save))._tag).toBe("Kept");

    const kept = yield* engine.result(draft);

    expect(kept).toEqual({ note: "neu und mehr", base: { note: "neu" } });
    expect(DraftBase.newer(kept, { note: "neu" })).toEqual({});
  }).pipe(Effect.scoped),
);

// A student catches up on older grades and leaves the date on today, as the sheet opened.
it.effect.each([
  {
    choice: "kept",
    replace: false,
    held: [
      [7, "Referat Oktober"],
      [12, undefined],
    ],
  },
  { choice: "replaced", replace: true, held: [[12, undefined]] },
])("a second Mitarbeit on one day: the first is $choice", ({ choice, replace, held }) =>
  Effect.gen(function* () {
    const accountId = `grades-one-day-${choice}`;
    const engine = yield* AccountEngineTesting.offline(accountId, pulled);
    const reading = GradesState.reading(accountId);

    engine.registry.mount(reading);

    const orals = (held: Option.Option<GradesState.Reading>) =>
      Option.match(held, {
        onNone: () => [],
        onSome: ({ grades }) => grades.filter(({ kind }) => kind === "Oral"),
      });

    /** Enters a grade as the sheet does, over the grades it shows. */
    const enter = Effect.fnUntraced(function* (id: string, touched: GradeInput.Draft) {
      const range = { start: date, end: date };

      const values = GradeInput.values(undefined, touched, {
        scale: "Points",
        days: { range },
        firstDay: date,
        end: date,
      });

      const shown = orals(yield* AtomRegistry.getResult(engine.registry, reading));

      const sameDay = GradeInput.sameDay(
        values,
        shown.map((grade) => ({ ...grade, otherScale: undefined })),
      );

      const save = GradesState.save(accountId);

      engine.registry.mount(save);
      engine.registry.set(save, {
        open: () => true,
        draft: "new-2026-1-ma",
        save: GradesState.Save.Create({
          notebook,
          id,
          courseId: Course.Id.make("ma"),
          termId: Term.Id.make("2026-1"),
          valid: Option.getOrThrow(GradeInput.decode(values, "Points", { range })),
          scale: "Points",
          replaces: replace ? sameDay : [],
          touched,
        }),
      });
      yield* engine.result(save);

      // The screen reads the grade before the next one is entered.
      return yield* AtomRegistry.toStreamResult(engine.registry, reading).pipe(
        Stream.map(orals),
        Stream.filter((grades) => grades.some((grade) => grade.id === id)),
        Stream.runHead,
        Effect.map(Option.getOrElse((): ReadonlyArray<Gradebook.Stored> => [])),
      );
    });

    yield* enter("6f9619ff-8b86-4011-b42d-00c04fc964ff", {
      kind: "Oral",
      value: 7,
      note: "Referat Oktober",
    });
    const both = yield* enter("2b4e28ba-2fa1-41d2-883f-0016d3cca427", { kind: "Oral", value: 12 });

    const entered = both
      .map((grade) => [grade.value, grade.note] as const)
      .sort(([one], [other]) => one - other);

    expect(entered).toEqual(held);
    expect(both.every((grade) => grade.enteredAt !== undefined)).toBe(true);
  }).pipe(Effect.scoped),
);

// Another device's note arrived between the press and the save.
it.effect("a replaced grade with a note the sheet didn't show stays for a card", () =>
  Effect.gen(function* () {
    const accountId = "grades-replaced-unseen";
    const known = "3c4e28ba-2fa1-41d2-883f-0016d3cca427";
    const entered = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

    const oral = (id: string, note: string): AccountEngineTesting.Pulled => [
      notebook,
      "Grade",
      id,
      {
        courseId: "ma",
        termId: "2026-1",
        kind: "Oral",
        value: 7,
        date: "2026-11-05",
        scale: "Points",
        note,
      },
    ];

    const engine = yield* AccountEngineTesting.offline(accountId, [
      ...pulled.filter(([, , id]) => id !== stored),
      oral(stored, "Vom iPad"),
      oral(known, "Referat Oktober"),
    ]);

    const save = GradesState.save(accountId);

    engine.registry.mount(save);
    engine.registry.set(save, {
      open: () => true,
      draft: "new-2026-1-ma",
      save: GradesState.Save.Create({
        notebook,
        id: entered,
        courseId: Course.Id.make("ma"),
        termId: Term.Id.make("2026-1"),
        valid: { ...valid, kind: "Oral", note: Grade.Note.make("Referat November") },
        scale: "Points",
        replaces: [
          { id: stored, note: undefined },
          { id: known, note: "Referat Oktober" },
        ],
        touched: {},
      }),
    });
    yield* engine.result(save);

    const [command] = yield* engine.result(
      Atom.runtime(AccountEngine.app(accountId)).atom(SyncClient.pending.run()),
    );

    expect(command?.lost?.map(({ id, part, row }) => [id, part, row["note"]])).toEqual([
      [stored, [], "Vom iPad"],
    ]);
    // What was seen of the old ones is no part of the new one.
    expect(command?.saw?.find(({ id }) => id === entered)).toMatchObject({
      seen: {},
      mine: { note: "Referat November" },
    });
  }).pipe(Effect.scoped),
);

// The sheet without a course is only in reach until the Halbjahr's first grade.
it.effect.each([
  ["and leaves its own sheet", false],
  ["and stays in its own where the device is full", true],
] as const)("what was begun without a course shows in a course's sheet, %s", ([, full]) =>
  Effect.gen(function* () {
    const accountId = `grades-adopt-${String(full)}`;
    const { registry, result } = yield* AccountEngineTesting.offline(accountId, pulled);

    const at = (of: string | undefined) =>
      GradesState.draft({ accountId, key: GradeInput.draftKey(undefined, of, "2026-1") });

    const [loose, own] = [at(undefined), at("ma")];
    const adopt = GradesState.adopt(accountId);
    const begun = { kind: "Oral", note: "Referat", course: "ma" } as const;

    for (const each of [loose, own]) registry.mount(each);
    registry.mount(own.unkept);
    registry.mount(adopt);

    yield* result(loose);
    yield* result(own);

    if (full) {
      yield* result(
        Atom.runtime(AccountEngine.app(accountId)).atom(
          Effect.flatMap(
            SqlClient.SqlClient,
            (sql) =>
              sql`create trigger full before insert on effect_key_value_store when new.id like '%-ma' begin select raise(abort, 'full'); end`,
          ),
        ),
      );
    }

    registry.set(own, { value: 9, note: "alt" });
    registry.set(loose, begun);
    registry.set(adopt, { courseId: "ma", termId: "2026-1" });

    expect(Exit.isFailure(yield* Effect.exit(result(adopt)))).toBe(full);
    expect(yield* result(own)).toEqual({ kind: "Oral", value: 9, note: "Referat" });
    expect(Option.isSome(registry.get(own.unkept))).toBe(full);
    expect(yield* result(loose)).toEqual(full ? begun : {});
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
    Grade.enter.name,
    "Grade.CourseNotChosen",
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.save(accountId), {
        open: gone,
        draft: "new-2026-1-kunst",
        save: GradesState.Save.Create({
          notebook,
          id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
          courseId: Course.Id.make("kunst"),
          termId: Term.Id.make("2026-1"),
          valid,
          scale: "Points",
          replaces: [],
          touched: { kind: "Written", value: 12 },
        }),
      }),
  ],
  [
    ExamSubjects.enterResult.name,
    "ExamSubjects.NotExamSubject",
    (accountId, { pressAndClose }) =>
      pressAndClose(GradesState.enterExamResult(accountId), {
        open: gone,
        notebook,
        subjectId: "kunst",
        points: 11,
      }),
  ],
];

// Another device changed what the form was about, and its screen closed with the press: only the
// refused change's card can still tell the student.
it.effect.each(refusing)(
  "%s refused after its screen closed keeps its reason",
  ([change, reason, press]) =>
    Effect.gen(function* () {
      const accountId = `grades-refused-${change}`;
      const engine = yield* AccountEngineTesting.offline(accountId, pulled);

      engine.registry.mount(GradesState.reading(accountId));
      yield* AtomRegistry.getResult(engine.registry, GradesState.reading(accountId));

      press(accountId, engine);

      expect(yield* engine.refused).toEqual([[change, reason]]);
      expect(yield* engine.waiting).toEqual([]);
    }).pipe(Effect.scoped),
);

// The device or a card holds the grade that was sent. Only what was picked after the press stays, so
// the next sheet doesn't offer the same grade a second time.
it.effect.each([
  ["saved", "ma", true, [Grade.enter.name], []],
  [
    "refused after its sheet closed",
    "kunst",
    false,
    [],
    [[Grade.enter.name, "Grade.CourseNotChosen"]],
  ],
] as const)(
  "a grade %s leaves only what was picked since",
  ([how, course, open, waiting, refused]) =>
    Effect.gen(function* () {
      const accountId = `grades-draft-${how}`;
      const key = `new-2026-1-${course}`;
      const engine = yield* AccountEngineTesting.offline(accountId, pulled);
      const draft = GradesState.draft({ accountId, key });
      const save = GradesState.save(accountId);
      const touched = { kind: "Written", value: 12 } as const;
      const sheet = [engine.registry.mount(save), engine.registry.mount(draft)];

      yield* engine.result(draft);
      engine.registry.set(draft, touched);
      engine.registry.set(save, {
        open: () => open,
        draft: key,
        save: GradesState.Save.Create({
          notebook,
          id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
          courseId: Course.Id.make(course),
          termId: Term.Id.make("2026-1"),
          valid,
          scale: "Points",
          replaces: [],
          touched,
        }),
      });
      engine.registry.set(draft, { ...touched, value: 11 });
      yield* engine.result(save);

      for (const leave of sheet) leave();

      expect([yield* engine.waiting, yield* engine.refused]).toEqual([waiting, refused]);

      // What the store holds, once the sheet's own atom has gone.
      const stored = Atom.runtime(
        KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId))),
      ).atom(
        Effect.flatMap(KeyValueStore.KeyValueStore, (store) => store.get(`grade-touched-${key}`)),
      );

      expect(yield* engine.result(stored)).toBe(json({ value: 11 }));
    }).pipe(Effect.scoped),
);

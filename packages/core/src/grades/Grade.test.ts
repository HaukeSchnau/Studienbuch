import { describe, expect, it } from "@effect/vitest";
import { Sync } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { Enrollment } from "../notebook/Enrollment.ts";
import { School } from "../school/School.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { Grade } from "./Grade.ts";
import type { GradeRules } from "./GradeRules.ts";

const { date, notebook, term } = Fixture;

const id = Grade.Id.make("6f1c2a9e-4b7d-4e21-9c3a-0d5e8f7a1b24");

const recorded = {
  notebook,
  id,
  courseId: Fixture.mathE,
  termId: term,
  kind: "Written",
  value: 12,
  date: date("2026-09-18"),
} as const;

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, Grade.Row.name, id));

/** The demo school under Niedersachsen's rules, grading from Jahrgang 8 as IGS Lilienthal does. */
const graded = (db: MemoryTx.Database, settings: Partial<School.Row>) =>
  Fixture.write(db, School.Row, Fixture.school, [
    [
      Fixture.school,
      {
        name: "Demo-Schule",
        timeZone: CivilTime.TimeZone.make("Europe/Berlin"),
        state: "DE-NI",
        firstGradedLevel: 8,
        ...settings,
      },
    ],
  ]);

/** Lena's winter term in `gradeLevel`, with Mathematik and Deutsch chosen. */
const enrolled = (db: MemoryTx.Database, gradeLevel: number) =>
  Fixture.write(db, Enrollment.Row, notebook, [
    [
      term,
      {
        termId: term,
        gradeLevel,
        classId: Fixture.class112,
        courseIds: [Fixture.mathE, Fixture.german],
      },
    ],
  ]);

const school = (gradeLevel = 11, settings: Partial<School.Row> = {}) =>
  Effect.gen(function* () {
    const db = yield* Fixture.make;

    yield* graded(db, settings);
    yield* enrolled(db, gradeLevel);

    return db;
  });

describe("grade.record", () => {
  it.effect("adds a grade for a course of the term's course choice", () =>
    Effect.gen(function* () {
      const db = yield* school();
      const note = Grade.Note.make("Stochastik");

      yield* Fixture.run(db, Grade.record, { ...recorded, note });

      expect(stored(db)).toEqual({
        courseId: "demo-ma-e",
        termId: "demo-2026-27-winter",
        kind: "Written",
        value: 12,
        date: "2026-09-18",
        note: "Stochastik",
        scale: "Points",
      });
    }),
  );

  it.effect("refuses a course the term's choice doesn't list, and writes nothing", () =>
    Effect.gen(function* () {
      const db = yield* school();

      const notChosen = yield* Effect.flip(
        Fixture.run(db, Grade.record, { ...recorded, courseId: Fixture.mathG }),
      );

      const otherTerm = yield* Effect.flip(
        Fixture.run(db, Grade.record, { ...recorded, termId: Fixture.nextTerm }),
      );

      expect(notChosen).toBeInstanceOf(Grade.CourseNotChosen);
      expect(otherTerm).toBeInstanceOf(Grade.CourseNotChosen);
      expect(otherTerm).toMatchObject({ termId: Fixture.nextTerm });
      expect(stored(db)).toBeUndefined();
    }),
  );

  it.effect("takes a past term from the notebook's copy once the server deleted its Kurswahl", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* graded(db, {});
      // Jahrgang 10, Sek I's marks: 12 points don't fit, a 2 does.
      yield* db.seed(notebook, CourseHistory.Row, Sync.idIn(CourseHistory.Row, notebook), {
        enrollments: [{ termId: term, gradeLevel: 10, courseIds: [Fixture.mathE, Fixture.german] }],
      });

      const offScale = yield* Effect.flip(Fixture.run(db, Grade.record, recorded));

      const notChosen = yield* Effect.flip(
        Fixture.run(db, Grade.record, { ...recorded, courseId: Fixture.mathG, value: 2 }),
      );

      yield* Fixture.run(db, Grade.record, { ...recorded, value: 2 });

      expect([offScale._tag, notChosen._tag]).toEqual(["Grade.OffScale", "Grade.CourseNotChosen"]);
      expect(stored(db)).toMatchObject({ courseId: "demo-ma-e", value: 2 });
    }),
  );

  // D84: Klausuren take whole points, Mitarbeit and Zwischenstand halves; Sek I has whole marks.
  const scales: ReadonlyArray<{
    readonly rule: string;
    readonly gradeLevel: number;
    readonly settings?: Partial<School.Row>;
    readonly kind: GradeRules.Kind;
    readonly value: number;
    readonly endOfTerm?: boolean;
    readonly takes: boolean;
  }> = [
    { rule: "a Klausur in points", gradeLevel: 11, kind: "Written", value: 15, takes: true },
    { rule: "a Klausur takes no half", gradeLevel: 11, kind: "Written", value: 12.5, takes: false },
    { rule: "the Mitarbeit takes a half", gradeLevel: 12, kind: "Oral", value: 9.5, takes: true },
    {
      rule: "a Zwischenstand takes a half",
      gradeLevel: 13,
      kind: "Overall",
      value: 0.5,
      takes: true,
    },
    {
      rule: "the Zeugnisnote takes no half",
      gradeLevel: 12,
      kind: "Overall",
      value: 11.5,
      endOfTerm: true,
      takes: false,
    },
    { rule: "no points above 15", gradeLevel: 11, kind: "Oral", value: 15.5, takes: false },
    { rule: "no points below 0", gradeLevel: 11, kind: "Overall", value: -1, takes: false },
    { rule: "a mark in Sek I", gradeLevel: 9, kind: "Written", value: 6, takes: true },
    { rule: "no tendency in Sek I", gradeLevel: 9, kind: "Oral", value: 2.5, takes: false },
    { rule: "no mark 0", gradeLevel: 10, kind: "Overall", value: 0, takes: false },
    { rule: "a Lernentwicklungsbericht", gradeLevel: 7, kind: "Written", value: 2, takes: false },
    {
      rule: "a state core doesn't know",
      gradeLevel: 11,
      settings: { state: "DE-BY" },
      kind: "Written",
      value: 12,
      takes: false,
    },
  ];

  it.effect.each(scales)("$rule", ({ gradeLevel, settings, kind, value, endOfTerm, takes }) =>
    Effect.gen(function* () {
      const db = yield* school(gradeLevel, settings);

      const result = yield* Effect.result(
        Fixture.run(db, Grade.record, { ...recorded, kind, value, endOfTerm }),
      );

      const outcome = Result.match(result, {
        onSuccess: () => "takes",
        onFailure: (error) => error._tag,
      });

      expect(outcome).toBe(takes ? "takes" : "Grade.OffScale");
    }),
  );

  it.effect("replaces the course's Mitarbeit or Gesamtnote of the same day, as legacy did", () =>
    Effect.gen(function* () {
      const db = yield* school();
      const replaced = Grade.Id.make("8a0e4c1b-1f2d-4c3e-9a4b-5c6d7e8f9a01");
      const klausur = Grade.Id.make("8a0e4c1b-1f2d-4c3e-9a4b-5c6d7e8f9a02");
      const dayBefore = Grade.Id.make("8a0e4c1b-1f2d-4c3e-9a4b-5c6d7e8f9a03");
      const otherScale = Grade.Id.make("8a0e4c1b-1f2d-4c3e-9a4b-5c6d7e8f9a04");
      const oral = { ...recorded, kind: "Oral", date: date("2026-10-21") } as const;

      // A mark from before the student corrected the Jahrgang to 11 doesn't count, so it stays.
      yield* db.seed(notebook, Grade.Row, otherScale, {
        courseId: "demo-ma-e",
        termId: "demo-2026-27-winter",
        kind: "Oral",
        value: 2,
        date: "2026-10-21",
        scale: "Marks",
      });

      yield* Fixture.run(db, Grade.record, { ...oral, id: replaced, value: 10 });
      yield* Fixture.run(db, Grade.record, { ...oral, id: klausur, kind: "Written", value: 9 });
      yield* Fixture.run(db, Grade.record, { ...oral, id: dayBefore, date: date("2026-10-20") });
      yield* Fixture.run(db, Grade.record, { ...oral, value: 11 });

      const kept = [replaced, klausur, dayBefore, otherScale, id].map((each) =>
        Option.isSome(db.stored(notebook, Grade.Row.name, each)),
      );

      expect(kept).toEqual([false, true, true, true, true]);
      expect(stored(db)).toMatchObject({ kind: "Oral", value: 11 });
    }),
  );
});

describe("grade.update", () => {
  it.effect("changes the fields it is given and keeps the rest, also a newer app's field", () =>
    Effect.gen(function* () {
      const db = yield* school();

      yield* db.seed(notebook, Grade.Row, id, {
        courseId: "demo-ma-e",
        termId: "demo-2026-27-winter",
        kind: "Written",
        value: 9,
        date: "2026-10-30",
        signatures: ["teacher"],
      });

      yield* Fixture.run(db, Grade.update, {
        notebook,
        id,
        value: 10,
        note: Grade.Note.make("Funktionen"),
      });

      expect(stored(db)).toEqual({
        courseId: "demo-ma-e",
        termId: "demo-2026-27-winter",
        kind: "Written",
        value: 10,
        date: "2026-10-30",
        note: "Funktionen",
        signatures: ["teacher"],
        scale: "Points",
      });

      yield* Fixture.run(db, Grade.update, { notebook, id, note: null });
      expect(stored(db)).not.toHaveProperty("note");
    }),
  );

  it.effect("checks the value against the kind the grade has after the change", () =>
    Effect.gen(function* () {
      const db = yield* school();

      yield* Fixture.run(db, Grade.record, { ...recorded, kind: "Oral", value: 10.5 });

      const error = yield* Effect.flip(
        Fixture.run(db, Grade.update, { notebook, id, kind: "Written" }),
      );

      expect(error).toBeInstanceOf(Grade.OffScale);
      expect(error).toMatchObject({ kind: "Written", value: 10.5 });
      expect(stored(db)).toMatchObject({ kind: "Oral", value: 10.5 });
    }),
  );

  it.effect("keeps the Zeugnisnote mark on a Gesamtnote only", () =>
    Effect.gen(function* () {
      const db = yield* school();

      yield* Fixture.run(db, Grade.record, { ...recorded, kind: "Oral", endOfTerm: true });
      expect(stored(db)).not.toHaveProperty("endOfTerm");

      yield* Fixture.run(db, Grade.update, { notebook, id, kind: "Overall", endOfTerm: true });
      expect(stored(db)).toMatchObject({ kind: "Overall", endOfTerm: true });

      yield* Fixture.run(db, Grade.update, { notebook, id, kind: "Oral" });
      expect(stored(db)).not.toHaveProperty("endOfTerm");

      // A mark sent after another device made the grade a Mitarbeit doesn't stick to it.
      yield* Fixture.run(db, Grade.update, { notebook, id, endOfTerm: true });
      expect(stored(db)).not.toHaveProperty("endOfTerm");
    }),
  );

  it.effect("still corrects a grade of a course the student dropped", () =>
    Effect.gen(function* () {
      const db = yield* school();

      yield* Fixture.run(db, Grade.record, recorded);
      yield* Fixture.enroll(db, [Fixture.german]);
      yield* Fixture.run(db, Grade.update, { notebook, id, value: 13 });

      expect(stored(db)).toMatchObject({ courseId: "demo-ma-e", value: 13 });
    }),
  );

  it.effect("corrects a grade on its own scale after the student corrected the Jahrgang", () =>
    Effect.gen(function* () {
      const db = yield* school(11);

      yield* Fixture.run(db, Grade.record, recorded);
      yield* enrolled(db, 10);
      yield* Fixture.run(db, Grade.update, { notebook, id, value: 13 });

      expect(stored(db)).toMatchObject({ value: 13, scale: "Points" });

      const error = yield* Effect.flip(Fixture.run(db, Grade.update, { notebook, id, value: 16 }));

      expect(error).toBeInstanceOf(Grade.OffScale);
    }),
  );

  it.effect("refuses a grade that is gone", () =>
    Effect.gen(function* () {
      const db = yield* school();
      const error = yield* Effect.flip(Fixture.run(db, Grade.update, { notebook, id, value: 3 }));

      expect(error).toBeInstanceOf(Grade.NotFound);
    }),
  );
});

describe("Grade.scaleOf", () => {
  const points = Option.some("Points" as const);
  const marks = Option.some("Marks" as const);

  // Rows from before grades kept a scale have none, and today's scale is the term's now.
  const rows: ReadonlyArray<{
    readonly rule: string;
    readonly grade: Parameters<typeof Grade.scaleOf>[0];
    readonly today: Option.Option<GradeRules.Graded>;
    readonly scale: Option.Option<GradeRules.Graded>;
  }> = [
    {
      rule: "a row's own scale",
      grade: { kind: "Written", value: 2, scale: "Points" },
      today: marks,
      scale: points,
    },
    { rule: "a 12 is points", grade: { kind: "Written", value: 12 }, today: marks, scale: points },
    { rule: "a 0 is points", grade: { kind: "Overall", value: 0 }, today: marks, scale: points },
    { rule: "a half is points", grade: { kind: "Oral", value: 2.5 }, today: marks, scale: points },
    { rule: "a 2 is today's", grade: { kind: "Written", value: 2 }, today: marks, scale: marks },
    {
      rule: "a 2 without a scale today",
      grade: { kind: "Written", value: 2 },
      today: Option.none(),
      scale: Option.none(),
    },
  ];

  it.each(rows)("$rule", ({ grade, today, scale }) => {
    expect(Grade.scaleOf(grade, today)).toEqual(scale);
  });
});

describe("grade.delete", () => {
  it.effect("deletes a grade, and deleting it again succeeds", () =>
    Effect.gen(function* () {
      const db = yield* school();

      yield* Fixture.run(db, Grade.record, recorded);
      yield* Fixture.run(db, Grade.delete, { notebook, id });
      yield* Fixture.run(db, Grade.delete, { notebook, id });

      expect(stored(db)).toBeUndefined();
    }),
  );
});

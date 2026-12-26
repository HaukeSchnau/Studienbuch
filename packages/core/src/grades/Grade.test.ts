import { describe, expect, it } from "@effect/vitest";
import { Sync } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { Enrollment } from "../notebook/Enrollment.ts";
import { School } from "../school/School.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { Grade } from "./Grade.ts";
import type { GradeRules } from "./GradeRules.ts";
import { Standing } from "./Standing.ts";

const { date, notebook, term } = Fixture;

const id = Grade.Id.make("6f1c2a9e-4b7d-4e21-9c3a-0d5e8f7a1b24");

const instant = Schema.decodeUnknownEffect(CivilTime.Instant);

const decodeRow = Schema.decodeUnknownEffect(Schema.Struct(Grade.Row.fields));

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

  // On the device that enters it, and replayed there on the answer another device gave meanwhile.
  it.effect(
    "takes last term's course in a term without a choice, and keeps it when the choice drops it",
    () =>
      Effect.gen(function* () {
        const inSummer = {
          ...recorded,
          termId: Fixture.nextTerm,
          date: date("2027-02-10"),
        };

        const open = yield* school();
        yield* Fixture.offerSummer(open);

        const notTaken = yield* Effect.flip(
          Fixture.run(open, Grade.record, { ...inSummer, courseId: Fixture.mathG }),
        );

        const answered = yield* school();
        yield* Fixture.offerSummer(answered);
        yield* Fixture.enroll(answered, [Fixture.german, Fixture.mathG], Fixture.nextTerm);

        // The year is over and its Kurswahlen are deleted, so only the winter's copy is left.
        const over = yield* Fixture.make;
        yield* graded(over, {});
        yield* Fixture.offerSummer(over);
        yield* over.seed(notebook, CourseHistory.Row, Sync.idIn(CourseHistory.Row, notebook), {
          enrollments: [{ termId: term, gradeLevel: 11, courseIds: [Fixture.mathE] }],
        });

        yield* Fixture.run(open, Grade.record, inSummer);
        yield* Fixture.run(answered, Grade.record, inSummer);
        yield* Fixture.run(over, Grade.record, inSummer);

        expect(stored(over)).toEqual(stored(open));
        expect(notTaken).toBeInstanceOf(Grade.CourseNotChosen);
        expect(stored(open)).toMatchObject({ courseId: "demo-ma-e", value: 12, scale: "Points" });
        expect(stored(answered)).toEqual(stored(open));
      }),
  );

  // The answer from another device put Lena in Jahrgang 10, where 2 points would read as the mark 2.
  it.effect(
    "keeps the scale of the Jahrgang the student had a course in that the answer drops",
    () =>
      Effect.gen(function* () {
        const inSummer = { ...recorded, termId: Fixture.nextTerm, date: date("2027-02-10") };

        for (const value of [2, 12]) {
          const answered = yield* school(11);
          yield* Fixture.offerSummer(answered);
          yield* Fixture.write(answered, Enrollment.Row, notebook, [
            [
              Fixture.nextTerm,
              { termId: Fixture.nextTerm, gradeLevel: 10, courseIds: [Fixture.german] },
            ],
          ]);
          yield* Fixture.run(answered, Grade.record, { ...inSummer, value });

          expect(stored(answered)).toMatchObject({ value, scale: "Points" });
        }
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

  // An older app's commands may still wait at the update. That app deleted the first of these two.
  it.effect("keeps the Mitarbeit of the same day", () =>
    Effect.gen(function* () {
      const db = yield* school();
      const first = Grade.Id.make("8a0e4c1b-1f2d-4c3e-9a4b-5c6d7e8f9a01");

      yield* Fixture.run(db, Grade.record, { ...recorded, kind: "Oral", id: first });
      yield* Fixture.run(db, Grade.record, { ...recorded, kind: "Oral" });

      expect(Option.isSome(db.stored(notebook, Grade.Row.name, first))).toBe(true);
      expect(stored(db)).toBeDefined();
    }),
  );
});

describe("grade.add", () => {
  const first = Grade.Id.make("8a0e4c1b-1f2d-4c3e-9a4b-5c6d7e8f9a01");
  const note = Grade.Note.make("Referat Oktober");
  const day = { ...recorded, date: date("2026-10-21") } as const;
  const zwischenstand = { ...day, kind: "Overall", value: 9.5 } as const;
  const zeugnisnote = { ...day, kind: "Overall", value: 11, endOfTerm: true } as const;

  type Entry = Omit<typeof Grade.record.args.Type, "id">;

  /** Which of the two grades are there once the second is entered after the first. */
  const entered = (one: Entry, two: Entry, replaces: ReadonlyArray<Grade.Id> = []) =>
    Effect.gen(function* () {
      const db = yield* school();
      const enteredAt = yield* instant("2026-10-21T16:00:00.000Z");

      yield* Fixture.run(db, Grade.add, { ...one, id: first, enteredAt, replaces: [] });
      yield* Fixture.run(db, Grade.add, { ...two, id, enteredAt, replaces });

      return [first, id].map((each) => Option.isSome(db.stored(notebook, Grade.Row.name, each)));
    });

  // The sheet starts on today, so a student who catches up on older grades enters them on one day.
  it.effect.each([
    { rule: "a Mitarbeit", one: { ...day, kind: "Oral", note }, two: { ...day, kind: "Oral" } },
    { rule: "a Klausur", one: day, two: day },
    { rule: "a Zwischenstand", one: zwischenstand, two: zwischenstand },
    { rule: "a Zeugnisnote, after a Zwischenstand", one: zeugnisnote, two: zwischenstand },
  ] as const)("keeps $rule", ({ one, two }) =>
    Effect.gen(function* () {
      expect(yield* entered(one, two)).toEqual([true, true]);
    }),
  );

  it.effect.each([
    {
      rule: "the Mitarbeit",
      one: { ...day, kind: "Oral" },
      two: { ...day, kind: "Oral" },
      kept: false,
    },
    {
      rule: "a Zeugnisnote by a Zwischenstand",
      one: zeugnisnote,
      two: zwischenstand,
      kept: true,
    },
    {
      rule: "the Mitarbeit, by one with a mark that only a Gesamtnote keeps",
      one: { ...day, kind: "Oral" },
      two: { ...day, kind: "Oral", endOfTerm: true },
      kept: false,
    },
    { rule: "a grade of another kind", one: day, two: { ...day, kind: "Oral" }, kept: true },
    {
      rule: "a grade moved to another day since",
      one: { ...day, date: date("2026-10-20") },
      two: day,
      kept: true,
    },
    {
      rule: "a grade of another course",
      one: { ...day, courseId: Fixture.german },
      two: day,
      kept: true,
    },
  ] as const)("chosen to be replaced: $rule, kept $kept", ({ one, two, kept }) =>
    Effect.gen(function* () {
      expect(yield* entered(one, two, [first])).toEqual([kept, true]);
    }),
  );

  // Offline, a device replays the new grade after another one corrected the Jahrgang.
  it.effect("keeps a chosen grade that is on another scale than the new one", () =>
    Effect.gen(function* () {
      const db = yield* school(11);
      const oral = { ...day, kind: "Oral" } as const;
      const enteredAt = yield* instant("2026-10-21T16:00:00.000Z");

      yield* Fixture.run(db, Grade.add, { ...oral, id: first, enteredAt, replaces: [] });
      yield* enrolled(db, 10);
      yield* Fixture.run(db, Grade.add, { ...oral, value: 4, enteredAt, replaces: [first] });

      expect(Option.isSome(db.stored(notebook, Grade.Row.name, first))).toBe(true);
      expect(stored(db)).toMatchObject({ value: 4, scale: "Marks" });
    }),
  );

  it.effect("never deletes the grade it adds", () =>
    Effect.gen(function* () {
      expect(yield* entered(day, day, [id])).toEqual([true, true]);
    }),
  );

  it.effect(
    "of one day's two, the one entered last still counts once the earlier is corrected",
    () =>
      Effect.gen(function* () {
        const db = yield* school();
        const oral = { ...day, kind: "Oral", replaces: [] } as const;

        yield* Fixture.run(db, Grade.add, {
          ...oral,
          id: first,
          value: 7,
          enteredAt: yield* instant("2026-10-21T16:00:00.000Z"),
        });
        yield* Fixture.run(db, Grade.add, {
          ...oral,
          enteredAt: yield* instant("2026-10-21T16:05:00.000Z"),
        });
        yield* Fixture.run(db, Grade.update, { notebook, id: first, value: 8 });

        const rows = yield* Effect.forEach(
          [first, id],
          (each) =>
            db.stored(notebook, Grade.Row.name, each).pipe(
              Option.getOrUndefined,
              decodeRow,
              Effect.map((row) => Grade.counted(each, row)),
            ),
          { concurrency: 1 },
        );

        expect(rows.map(({ value }) => value)).toEqual([8, 12]);
        expect(Option.map(Standing.parts(rows).oral, ({ value }) => value)).toEqual(
          Option.some(12),
        );
      }),
  );
});

// It may wait on the device for days, behind a photo, while another one corrects the Jahrgang.
describe("grade.enter", () => {
  it.effect("keeps the scale the grade was typed on, whatever Jahrgang it finds", () =>
    Effect.gen(function* () {
      const enteredAt = yield* instant("2026-10-21T16:00:00.000Z");

      const typed = Effect.fnUntraced(function* (value: number, gradeLevel: number) {
        const db = yield* school(gradeLevel);

        yield* Fixture.run(db, Grade.enter, {
          ...recorded,
          value,
          enteredAt,
          scale: "Points",
          replaces: [],
        });

        return stored(db);
      });

      for (const value of [2, 12]) {
        expect(yield* typed(value, 11)).toMatchObject({ value, scale: "Points" });
        expect(yield* typed(value, 10)).toEqual(yield* typed(value, 11));
      }

      expect(yield* Effect.flip(typed(16, 11))).toBeInstanceOf(Grade.OffScale);

      // An older app names no scale, so its waiting grade is read on the one it finds.
      const older = yield* school(10);
      yield* Fixture.run(older, Grade.add, { ...recorded, value: 2, enteredAt, replaces: [] });
      expect(stored(older)).toMatchObject({ value: 2, scale: "Marks" });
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

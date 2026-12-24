import { describe, expect, it } from "@effect/vitest";
import { Sync } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { Course } from "../school/Course.ts";
import { Signature } from "../signatures/Signature.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import type { Timetable } from "../timetable/Timetable.ts";
import { Absence } from "./Absence.ts";

const { date, notebook, term, mathE, german } = Fixture;

const id = Absence.Id.make("2b7e4f1a-9c3d-4e58-8a21-6d0f5c9e7b13");

const other = Absence.Id.make("8d1f6a2c-3e4b-4c7d-9f10-2a5b6c7d8e9f");

/** Monday to Wednesday as `"2026-11-16 2026-11-18"`, or one day. */
const days = (text: string): CivilTime.DateRange => {
  const [start = "", end = start] = text.split(" ");

  return { start: date(start), end: date(end) };
};

/** A course with the day of each lesson it missed. */
const missedIn = (courseId: Course.Id, first: string, ...more: ReadonlyArray<string>) => ({
  courseId,
  lessons: [date(first), ...more.map(date)] as const,
});

const recorded = {
  notebook,
  id,
  termId: term,
  days: days("2026-11-16"),
  reason: Absence.Reason.make("krank"),
  courses: [missedIn(mathE, "2026-11-16", "2026-11-16")],
} as const;

const stored = (db: MemoryTx.Database, key = id) =>
  Option.getOrUndefined(db.stored(notebook, Absence.Row.name, key));

/** Lena's winter term with Mathematik and Deutsch chosen. */
const enrolled = Effect.gen(function* () {
  const db = yield* Fixture.make;

  yield* Fixture.enroll(db, [mathE, german]);

  return db;
});

describe("absence.record", () => {
  it.effect("notes the days, the reason and each course once, by course and by day", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;

      yield* Fixture.run(db, Absence.record, {
        ...recorded,
        days: days("2026-11-16 2026-11-18"),
        courses: [
          missedIn(mathE, "2026-11-18", "2026-11-16", "2026-11-16"),
          missedIn(german, "2026-11-17"),
          missedIn(mathE, "2026-11-17"),
        ],
      });

      expect(stored(db)).toEqual({
        termId: "demo-2026-27-winter",
        days: { start: "2026-11-16", end: "2026-11-18" },
        reason: "krank",
        courses: [
          { courseId: "demo-de-11.2", lessons: ["2026-11-17"] },
          { courseId: "demo-ma-e", lessons: ["2026-11-16", "2026-11-16", "2026-11-18"] },
        ],
      });
    }),
  );

  it.effect("refuses a course the term's choice doesn't list, and writes nothing", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;

      const notChosen = yield* Effect.flip(
        Fixture.run(db, Absence.record, {
          ...recorded,
          courses: [missedIn(mathE, "2026-11-16"), missedIn(Fixture.mathG, "2026-11-16")],
        }),
      );

      const otherTerm = yield* Effect.flip(
        Fixture.run(db, Absence.record, { ...recorded, termId: Fixture.nextTerm }),
      );

      expect(notChosen).toBeInstanceOf(Absence.CourseNotChosen);
      expect(notChosen).toMatchObject({ courseId: Fixture.mathG });
      expect(otherTerm).toBeInstanceOf(Absence.CourseNotChosen);
      expect(stored(db)).toBeUndefined();
    }),
  );

  it.effect("finds a past term's courses in the notebook's copy once its Kurswahl is gone", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* db.seed(notebook, CourseHistory.Row, Sync.idIn(CourseHistory.Row, notebook), {
        enrollments: [{ termId: term, gradeLevel: 11, courseIds: [mathE, german] }],
      });

      const notChosen = yield* Effect.flip(
        Fixture.run(db, Absence.record, {
          ...recorded,
          courses: [missedIn(Fixture.mathG, "2026-11-16")],
        }),
      );

      yield* Fixture.run(db, Absence.record, recorded);

      expect(notChosen).toBeInstanceOf(Absence.CourseNotChosen);
      expect(stored(db)).toMatchObject({ courses: [{ courseId: "demo-ma-e" }] });
    }),
  );

  // The first absence runs from Monday to Wednesday: Mathematik on Monday and Wednesday, Deutsch
  // on Tuesday.
  it.effect.each([
    { rule: "Mathematik on Monday", course: mathE, day: "2026-11-16", takes: false },
    { rule: "Mathematik on Wednesday", course: mathE, day: "2026-11-18", takes: false },
    { rule: "Deutsch on Tuesday", course: german, day: "2026-11-17", takes: false },
    {
      rule: "Mathematik on Tuesday, inside its days",
      course: mathE,
      day: "2026-11-17",
      takes: true,
    },
    { rule: "Deutsch on Monday", course: german, day: "2026-11-16", takes: true },
    { rule: "Mathematik on Thursday", course: mathE, day: "2026-11-19", takes: true },
  ])("$rule: takes $takes", ({ course, day, takes }) =>
    Effect.gen(function* () {
      const db = yield* enrolled;

      yield* Fixture.run(db, Absence.record, {
        ...recorded,
        days: days("2026-11-16 2026-11-18"),
        courses: [missedIn(mathE, "2026-11-16", "2026-11-18"), missedIn(german, "2026-11-17")],
      });

      const result = yield* Effect.result(
        Fixture.run(db, Absence.record, {
          ...recorded,
          id: other,
          days: days(`2026-11-13 2026-11-20`),
          courses: [missedIn(course, day)],
        }),
      );

      const outcome = Result.match(result, {
        onSuccess: () => "takes",
        onFailure: (error) => error._tag,
      });

      expect(outcome).toBe(takes ? "takes" : "Absence.AlreadyRecorded");
      expect(stored(db, other) !== undefined).toBe(takes);
    }),
  );
});

describe("absence.delete", () => {
  it.effect("removes the absence, and succeeds again once it is gone", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;

      yield* Fixture.run(db, Absence.record, recorded);
      yield* Fixture.run(db, Absence.delete, { notebook, id });
      yield* Fixture.run(db, Absence.delete, { notebook, id });

      expect(stored(db)).toBeUndefined();
    }),
  );
});

/** A signature by the last digit of its id, and of the one it was drawn under. */
const signature = (digit: number, follows?: number): Signature.Drawn => {
  const idOf = (last: number) =>
    Signature.Id.make(`5c0d9f3e-1b2a-4c4d-8e5f-60718293a4b${String(last)}`);

  const drawn = {
    id: idOf(digit),
    strokes: Signature.Strokes.make("M120 210l3 -2 4 1"),
    signedOn: date("2026-11-19"),
  };

  return follows === undefined ? drawn : { ...drawn, follows: idOf(follows) };
};

type Signed = Pick<Absence.Row, "parentSignature" | "teacherSignature">;

const decodeRow = Schema.decodeUnknownEffect(Absence.Row.codec);

const status = (row: Signed, ofAge = false) =>
  Absence.signers(row, ofAge).map((each) => `${each.signer} ${each.status}`);

describe("absence.sign", () => {
  const sign = (db: MemoryTx.Database, signer: Signature.Signer, drawn: Signature.Drawn | null) =>
    Fixture.run(db, Absence.sign, { notebook, id, signer, signature: drawn });

  it.effect("sets a signature, replaces it and removes it, and keeps the rest of the row", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;

      yield* Fixture.run(db, Absence.record, recorded);
      const before = stored(db);

      yield* sign(db, "parent", signature(1));
      yield* sign(db, "teacher", signature(2, 1));
      const both = stored(db);

      yield* sign(db, "parent", signature(3));
      yield* sign(db, "teacher", null);
      const replaced = stored(db);

      yield* sign(db, "parent", null);

      const json = (digit: number) => ({
        id: signature(digit).id,
        strokes: "M120 210l3 -2 4 1",
        signedOn: "2026-11-19",
      });

      expect(both).toEqual({
        ...Object(before),
        parentSignature: json(1),
        teacherSignature: { ...json(2), follows: signature(1).id },
      });
      expect(replaced).toEqual({ ...Object(before), parentSignature: json(3) });
      expect(stored(db)).toEqual(before);
    }),
  );

  it.effect("refuses an absence that is gone, and writes nothing", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;
      const gone = yield* Effect.flip(sign(db, "parent", signature(1)));

      expect(gone).toBeInstanceOf(Absence.NotFound);
      expect(stored(db)).toBeUndefined();
    }),
  );
});

describe("Absence.signers", () => {
  it.each<{
    rule: string;
    row: Signed;
    minor: ReadonlyArray<string>;
    ofAge: ReadonlyArray<string>;
  }>([
    {
      rule: "nobody has signed",
      row: {},
      minor: ["parent Missing", "teacher Missing"],
      ofAge: ["teacher Missing"],
    },
    {
      rule: "the parent has signed",
      row: { parentSignature: signature(1) },
      minor: ["parent Signed", "teacher Missing"],
      ofAge: ["parent Signed", "teacher Missing"],
    },
    {
      rule: "the teacher has signed under the parent's signature",
      row: { parentSignature: signature(1), teacherSignature: signature(2, 1) },
      minor: ["parent Signed", "teacher Signed"],
      ofAge: ["parent Signed", "teacher Signed"],
    },
    {
      rule: "the parent's signature was replaced after the teacher's",
      row: { parentSignature: signature(3), teacherSignature: signature(2, 1) },
      minor: ["parent Signed", "teacher Again"],
      ofAge: ["parent Signed", "teacher Signed"],
    },
    {
      rule: "the parent's signature was removed after the teacher's",
      row: { teacherSignature: signature(2, 1) },
      minor: ["parent Missing", "teacher Again"],
      ofAge: ["teacher Signed"],
    },
    {
      rule: "only the teacher has signed",
      row: { teacherSignature: signature(2) },
      minor: ["parent Missing", "teacher Again"],
      ofAge: ["teacher Signed"],
    },
  ])("says who is missing once $rule", ({ row, minor, ofAge }) => {
    const excused = (each: ReadonlyArray<string>) => each.every((one) => one.endsWith("Signed"));

    expect(status(row)).toEqual(minor);
    expect(status(row, true)).toEqual(ofAge);
    expect(Absence.excused(row, false)).toBe(excused(minor));
    expect(Absence.excused(row, true)).toBe(excused(ofAge));
  });

  // One device replaces the parent's signature while the other adds the teacher's under the old one.
  it.effect.each([{ first: "parent" as const }, { first: "teacher" as const }])(
    "ends alike when the $first's signature arrives first",
    ({ first }) =>
      Effect.gen(function* () {
        const db = yield* enrolled;

        yield* Fixture.run(db, Absence.record, recorded);

        const sign = (signer: Signature.Signer, drawn: Signature.Drawn) =>
          Fixture.run(db, Absence.sign, { notebook, id, signer, signature: drawn });

        yield* sign("parent", signature(1));

        const replace = sign("parent", signature(3));
        const confirm = sign("teacher", signature(2, 1));

        yield* first === "parent"
          ? Effect.andThen(replace, confirm)
          : Effect.andThen(confirm, replace);

        const row = yield* decodeRow(stored(db));

        expect(status(row)).toEqual(["parent Signed", "teacher Again"]);
      }),
  );
});

describe("Absence.missed", () => {
  const off = { previousTeacherIds: [], previousRoomIds: [] };

  /** A lesson as `"2026-11-16 ma"`. */
  const lesson = (text: string, more: Partial<Timetable.Timed> = {}): Timetable.Timed => {
    const [day = "", course = ""] = text.split(" ");

    return {
      courseId: Course.Id.make(course),
      date: date(day),
      start: 0,
      end: 1,
      teacherIds: [],
      roomIds: [],
      status: "Regular",
      ...more,
    };
  };

  const plan: Timetable.Plan<Timetable.Timed> = {
    lessons: [
      lesson("2026-11-13 ma"),
      lesson("2026-11-17 ma"),
      // Both halves of Monday's double period.
      lesson("2026-11-16 ma"),
      lesson("2026-11-16 ma"),
      lesson("2026-11-16 de"),
      lesson("2026-11-16 bi", { status: "Cancelled", change: { kind: "Cancelled", ...off } }),
      lesson("2026-11-17 ge", { status: "Changed", change: { kind: "Released", ...off } }),
      lesson("2026-11-17 de", { status: "Changed", change: { kind: "Substitution", ...off } }),
      lesson("2026-11-18 ku"),
      lesson("2026-11-19 sp"),
      lesson("2026-11-23 ma"),
    ],
    closures: [{ name: "Studientag", dates: [days("2026-11-18")] }],
    coveredUntil: date("2026-11-20"),
  };

  const missed = (range: string) =>
    Absence.missed(plan, days(range)).map(
      ({ courseId, lessons }) => `${courseId} ${lessons.map(CivilTime.format).join(" ")}`,
    );

  it.each([
    {
      rule: "each course's lessons that take place by day, halves of a double period apart",
      range: "2026-11-16",
      missed: ["de 2026-11-16", "ma 2026-11-16 2026-11-16"],
    },
    {
      rule: "a substitution, but no Entfall or Freisetzung",
      range: "2026-11-16 2026-11-17",
      missed: ["de 2026-11-16 2026-11-17", "ma 2026-11-16 2026-11-16 2026-11-17"],
    },
    { rule: "nothing in a closure", range: "2026-11-18", missed: [] },
    { rule: "nothing after the Stand", range: "2026-11-19 2026-11-27", missed: ["sp 2026-11-19"] },
  ])("counts $rule", ({ range, missed: is }) => {
    expect(missed(range)).toEqual(is);
  });

  it.each([
    { rule: "a day with a lesson", absences: [["2026-11-16"]], is: 1 },
    {
      rule: "a day two absences share once",
      absences: [["2026-11-16", "2026-11-17"], ["2026-11-17"]],
      is: 2,
    },
  ])("counts as days $rule", ({ absences, is }) => {
    const rows = absences.map(([first = "", ...more]) => ({
      courses: [missedIn(mathE, first, ...more)] as const,
    }));

    expect(Absence.days(rows)).toBe(is);
  });

  it("adds an absence's lessons over its courses", () => {
    expect(
      Absence.lessons({
        courses: [missedIn(mathE, "2026-11-16", "2026-11-16"), missedIn(german, "2026-11-17")],
      }),
    ).toBe(3);
  });
});

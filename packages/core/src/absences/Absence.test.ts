import { describe, expect, it } from "@effect/vitest";
import { Sync, Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { NotebookProfile } from "../notebook/NotebookProfile.ts";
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

const parent = Absence.Parent.make({});

const teacherOf = (courseId: Course.Id) => Absence.Teacher.make({ courseId });

const decodeRow = Schema.decodeUnknownEffect(Absence.Row.codec);

const byCourse: Absence.Rule = { ofAge: false, byClassTeacher: false };

const nameOf = (signer: Absence.Signer) =>
  signer._tag === "Teacher" ? signer.courseId : signer._tag === "Parent" ? "parent" : "class";

/** `"parent Signed"`, or `"demo-ma-e Missing"` for a course's teacher. */
const status = (row: Parameters<typeof Absence.signers>[0], rule = byCourse) =>
  Absence.signers(row, rule).map((each) => `${nameOf(each.signer)} ${each.status}`);

/** Mathematik and Deutsch missed on one day. */
const twoCourses = {
  ...recorded,
  courses: [missedIn(mathE, "2026-11-16"), missedIn(german, "2026-11-16")],
} as const;

/** A Klausur in each of the two courses, both missed on Monday. */
const withExams = {
  ...twoCourses,
  exams: [
    { courseId: mathE, date: date("2026-11-16"), kind: "Klausur Sek2" },
    { courseId: german, date: date("2026-11-16") },
  ],
  partDays: [date("2026-11-16")],
};

const settle = (courseId: Course.Id, settled = true) => ({
  notebook,
  id,
  courseId,
  date: date("2026-11-16"),
  settled,
});

/** Each noted exam as `"demo-ma-e open"`. */
const exams = (row: Pick<Absence.Row, "exams">) =>
  (row.exams ?? []).map((exam) => `${exam.courseId} ${exam.settled ? "settled" : "open"}`);

describe("absence.enter and absence.settleExam", () => {
  const entered = Effect.gen(function* () {
    const db = yield* enrolled;

    yield* Fixture.run(db, Absence.enter, withExams);

    return db;
  });

  it.effect("notes what absence.record does, with the missed exams open and the part days", () =>
    Effect.gen(function* () {
      const db = yield* entered;

      yield* Fixture.run(db, Absence.record, { ...twoCourses, id: other, termId: term }).pipe(
        Effect.flip,
        Effect.map((refused) => expect(refused).toBeInstanceOf(Absence.AlreadyRecorded)),
      );

      expect(stored(db)).toEqual({
        termId: "demo-2026-27-winter",
        days: { start: "2026-11-16", end: "2026-11-16" },
        reason: "krank",
        courses: [
          { courseId: "demo-de-11.2", lessons: ["2026-11-16"] },
          { courseId: "demo-ma-e", lessons: ["2026-11-16"] },
        ],
        exams: [
          { courseId: "demo-ma-e", date: "2026-11-16", kind: "Klausur Sek2", settled: false },
          { courseId: "demo-de-11.2", date: "2026-11-16", settled: false },
        ],
        partDays: ["2026-11-16"],
      });
    }),
  );

  it.effect("leaves both out where there is nothing to note, as in a row saved before them", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;

      yield* Fixture.run(db, Absence.enter, { ...twoCourses, exams: [], partDays: [] });
      const now = stored(db);

      yield* Fixture.run(db, Absence.delete, { notebook, id });
      yield* Fixture.run(db, Absence.record, twoCourses);

      expect(now).toEqual(stored(db));
      expect(now).not.toHaveProperty("exams");
    }),
  );

  // Two devices, offline: each settles an exam, or both the same one.
  it.effect.each([
    { rule: "two exams", first: mathE, second: german, is: ["settled", "settled"] },
    { rule: "two exams, the other way", first: german, second: mathE, is: ["settled", "settled"] },
    { rule: "the same exam", first: mathE, second: mathE, is: ["settled", "open"] },
  ])("two devices that settle $rule end alike", ({ first, second, is }) =>
    Effect.gen(function* () {
      const db = yield* entered;

      yield* Fixture.run(db, Absence.settleExam, settle(first));
      yield* Fixture.run(db, Absence.settleExam, settle(second));

      expect(exams(yield* decodeRow(stored(db)))).toEqual([
        `${mathE} ${is[0]}`,
        `${german} ${is[1]}`,
      ]);
    }),
  );

  it.effect("opens an exam again, and writes nothing for one that isn't there", () =>
    Effect.gen(function* () {
      const db = yield* entered;
      const before = stored(db);

      yield* Fixture.run(db, Absence.settleExam, settle(mathE));
      yield* Fixture.run(db, Absence.settleExam, settle(mathE, false));
      yield* Fixture.run(db, Absence.settleExam, settle(Fixture.art));

      expect(stored(db)).toEqual(before);

      yield* Fixture.run(db, Absence.delete, { notebook, id });
      yield* Fixture.run(db, Absence.settleExam, settle(mathE));

      expect(stored(db)).toBeUndefined();
    }),
  );

  it.effect("keeps both through a signature given in the app one release back", () =>
    Effect.gen(function* () {
      const db = yield* entered;
      const { exams: _, partDays: __, ...fields } = Absence.Row.fields;

      const before = Sync.table("Absence", {
        class: "encrypted",
        ids: "random",
        fields,
        indexes: ["termId"],
        writableBy: { notebook: ["owner"] },
      });

      yield* Fixture.run(db, Absence.settleExam, settle(mathE));
      yield* db.transaction(
        { actor: "lena", writes: [before], location: "client" },
        Effect.flatMap(Tx.Service, (tx) =>
          tx.patch(before, notebook, id, { parentSignature: signature(1) }),
        ),
      );

      const row = yield* decodeRow(stored(db));

      expect(row.parentSignature?.id).toBe(signature(1).id);
      expect(exams(row)).toEqual([`${mathE} settled`, `${german} open`]);
      expect(row.partDays).toEqual([date("2026-11-16")]);
    }),
  );
});

/** Who `absence.sign` takes; the class teacher's commands name no signer. */
type Signer = (typeof Absence.sign.args.Type)["signer"];

describe("absence.sign and absence.unsign", () => {
  const sign = (db: MemoryTx.Database, signer: Signer, drawn: Signature.Drawn) =>
    Fixture.run(db, Absence.sign, { notebook, id, signer, signature: drawn });

  const unsign = (db: MemoryTx.Database, signer: Signer, drawn: Signature.Drawn) =>
    Fixture.run(db, Absence.unsign, { notebook, id, signer, signature: drawn.id });

  const noted = Effect.gen(function* () {
    const db = yield* enrolled;

    yield* Fixture.run(db, Absence.record, twoCourses);

    return db;
  });

  it.effect("adds and removes one signature, and keeps the others and the row", () =>
    Effect.gen(function* () {
      const db = yield* noted;
      const before = stored(db);

      yield* sign(db, parent, signature(1));
      yield* sign(db, teacherOf(mathE), signature(2, 1));
      yield* sign(db, teacherOf(german), signature(4, 1));
      const all = stored(db);

      yield* unsign(db, teacherOf(mathE), signature(2));
      const without = stored(db);

      yield* unsign(db, teacherOf(german), signature(4));
      yield* unsign(db, parent, signature(1));

      const json = (digit: number) => ({
        id: signature(digit).id,
        strokes: "M120 210l3 -2 4 1",
        signedOn: "2026-11-19",
      });

      const ofGerman = { [german]: { ...json(4), follows: signature(1).id } };
      const signed = { ...Object(before), parentSignature: json(1) };

      expect(all).toEqual({
        ...signed,
        teacherSignatures: { [mathE]: { ...json(2), follows: signature(1).id }, ...ofGerman },
      });
      expect(without).toEqual({ ...signed, teacherSignatures: ofGerman });
      expect(stored(db)).toEqual(before);
    }),
  );

  it.effect("refuses to sign an absence that is gone, and removes nothing from it", () =>
    Effect.gen(function* () {
      const db = yield* enrolled;
      const gone = yield* Effect.flip(sign(db, parent, signature(1)));

      yield* unsign(db, parent, signature(1));

      expect(gone).toBeInstanceOf(Absence.NotFound);
      expect(stored(db)).toBeUndefined();
    }),
  );

  // Another device replaced the parent's signature 1 by 3, and the teacher signed again as 5. Then
  // this one's command arrives, which it ran offline while it still saw 1 and the teacher's 2.
  it.effect.each<{ late: string; run: (db: MemoryTx.Database) => ReturnType<typeof sign> }>([
    { late: "a teacher's drawing", run: (db) => sign(db, teacherOf(mathE), signature(2, 1)) },
    { late: "a teacher's removal", run: (db) => unsign(db, teacherOf(mathE), signature(2)) },
    { late: "a parent's drawing", run: (db) => sign(db, parent, signature(1)) },
    { late: "a parent's removal", run: (db) => unsign(db, parent, signature(1)) },
  ])("$late made offline takes no later signature away", ({ run }) =>
    Effect.gen(function* () {
      const db = yield* noted;

      yield* sign(db, parent, signature(3));
      yield* sign(db, teacherOf(mathE), signature(5, 3));
      const before = stored(db);

      yield* run(db);

      expect(stored(db)).toEqual(before);
    }),
  );

  it.effect(
    "a late drawing leaves a teacher's signature that counts as the student is of age",
    () =>
      Effect.gen(function* () {
        const db = yield* noted;

        yield* sign(db, parent, signature(1));
        yield* sign(db, teacherOf(mathE), signature(5, 1));
        yield* Fixture.run(db, NotebookProfile.update, { notebook, adult: true });
        yield* unsign(db, parent, signature(1));
        const before = stored(db);

        yield* sign(db, teacherOf(mathE), signature(2, 1));

        expect(stored(db)).toEqual(before);
      }),
  );

  it.effect("the class teacher's goes the same way, beside the courses' teachers'", () =>
    Effect.gen(function* () {
      const db = yield* noted;

      const classSign = (drawn: Signature.Drawn) =>
        Fixture.run(db, Absence.classTeacherSign, { notebook, id, signature: drawn });

      yield* sign(db, parent, signature(1));
      yield* sign(db, teacherOf(mathE), signature(2, 1));
      const before = stored(db);

      yield* classSign(signature(6, 1));
      yield* classSign(signature(7, 1));
      const signed = stored(db);

      yield* Fixture.run(db, Absence.classTeacherUnsign, {
        notebook,
        id,
        signature: signature(6).id,
      });

      expect(signed).toMatchObject({
        classTeacherSignature: { id: signature(6).id, follows: signature(1).id },
        teacherSignatures: { [mathE]: { id: signature(2).id } },
      });
      expect(stored(db)).toEqual(before);
    }),
  );

  // One device replaces the parent's signature while another adds a teacher's under the old one.
  it.effect.each([{ first: "parent" }, { first: "teacher" }])(
    "ends alike when the $first's signature arrives first, and the teacher can sign again",
    ({ first }) =>
      Effect.gen(function* () {
        const db = yield* noted;

        yield* sign(db, parent, signature(1));

        const replace = Effect.andThen(
          unsign(db, parent, signature(1)),
          sign(db, parent, signature(3)),
        );

        const confirm = sign(db, teacherOf(mathE), signature(2, 1));

        yield* first === "parent"
          ? Effect.andThen(replace, confirm)
          : Effect.andThen(confirm, replace);

        const both = status(yield* decodeRow(stored(db)));

        yield* sign(db, teacherOf(mathE), signature(5, 3));

        expect(both).toEqual(["parent Signed", `${german} Missing`, `${mathE} Again`]);
        expect(status(yield* decodeRow(stored(db)))).toContain(`${mathE} Signed`);
      }),
  );
});

describe("Absence.signers", () => {
  const { courses } = twoCourses;
  const parentSignature = signature(1);
  const both = { [mathE]: signature(2, 1), [german]: signature(4, 1) };

  it.each([
    {
      rule: "nobody has signed",
      row: { courses },
      minor: ["parent Missing", `${mathE} Missing`, `${german} Missing`],
      due: ["parent"],
      ofAge: [`${mathE} Missing`, `${german} Missing`],
    },
    {
      rule: "the parent and one of two teachers have signed",
      row: { courses, parentSignature, teacherSignatures: { [mathE]: signature(2, 1) } },
      minor: ["parent Signed", `${mathE} Signed`, `${german} Missing`],
      due: [german],
      ofAge: ["parent Signed", `${mathE} Signed`, `${german} Missing`],
    },
    {
      rule: "everyone has signed",
      row: { courses, parentSignature, teacherSignatures: both },
      minor: ["parent Signed", `${mathE} Signed`, `${german} Signed`],
      due: [],
      ofAge: ["parent Signed", `${mathE} Signed`, `${german} Signed`],
    },
    {
      rule: "the parent's signature was replaced after the teachers'",
      row: { courses, parentSignature: signature(3), teacherSignatures: both },
      minor: ["parent Signed", `${mathE} Again`, `${german} Again`],
      due: [mathE, german],
      ofAge: ["parent Signed", `${mathE} Signed`, `${german} Signed`],
    },
    {
      rule: "the parent's signature was removed after the teachers'",
      row: { courses, teacherSignatures: both },
      minor: ["parent Missing", `${mathE} Again`, `${german} Again`],
      due: ["parent"],
      ofAge: [`${mathE} Signed`, `${german} Signed`],
    },
    {
      rule: "a teacher of a course it didn't miss has signed",
      row: { courses, parentSignature, teacherSignatures: { [Fixture.mathG]: signature(2, 1) } },
      minor: ["parent Signed", `${mathE} Missing`, `${german} Missing`],
      due: [mathE, german],
      ofAge: ["parent Signed", `${mathE} Missing`, `${german} Missing`],
    },
  ])("says who is missing, and who is next, once $rule", ({ row, minor, due, ofAge }) => {
    const adult = { ...byCourse, ofAge: true };
    const all = Absence.signers(row, byCourse);

    const next = all.flatMap((each) => (Absence.due(each, all) ? [nameOf(each.signer)] : []));

    expect(status(row)).toEqual(minor);
    expect(next).toEqual(due);
    expect(status(row, adult)).toEqual(ofAge);
    expect(Absence.excused(row, byCourse)).toBe(minor.every((one) => one.endsWith("Signed")));
    expect(Absence.excused(row, adult)).toBe(ofAge.every((one) => one.endsWith("Signed")));
  });

  const byClass: Absence.Rule = { ofAge: false, byClassTeacher: true };
  const classTeacherSignature = signature(6, 1);

  // What was signed under the other rule keeps counting, as when a student corrects the Jahrgang.
  it.each([
    {
      once: "nobody has signed",
      row: { courses },
      byClass: ["parent Missing", "class Missing"],
      byCourse: ["parent Missing", `${mathE} Missing`, `${german} Missing`],
      excused: [false, false],
    },
    {
      once: "the class teacher has signed",
      row: { courses, parentSignature, classTeacherSignature },
      byClass: ["parent Signed", "class Signed"],
      byCourse: ["parent Signed", "class Signed"],
      excused: [true, true],
    },
    {
      once: "each course's teacher has signed",
      row: { courses, parentSignature, teacherSignatures: both },
      byClass: ["parent Signed", `${mathE} Signed`, `${german} Signed`],
      byCourse: ["parent Signed", `${mathE} Signed`, `${german} Signed`],
      excused: [true, true],
    },
    {
      once: "one course's teacher has signed",
      row: { courses, parentSignature, teacherSignatures: { [mathE]: signature(2, 1) } },
      byClass: ["parent Signed", "class Missing", `${mathE} Signed`],
      byCourse: ["parent Signed", `${mathE} Signed`, `${german} Missing`],
      excused: [false, false],
    },
    {
      once: "the parent's signature was replaced after everyone's",
      row: {
        courses,
        parentSignature: signature(3),
        classTeacherSignature,
        teacherSignatures: { [mathE]: signature(2, 1) },
      },
      byClass: ["parent Signed", "class Again", `${mathE} Void`],
      byCourse: ["parent Signed", "class Void", `${mathE} Again`, `${german} Missing`],
      excused: [false, false],
    },
    {
      once: "the class teacher signed again under the new one",
      row: {
        courses,
        parentSignature: signature(3),
        classTeacherSignature: signature(7, 3),
        teacherSignatures: { [mathE]: signature(2, 1) },
      },
      byClass: ["parent Signed", "class Signed", `${mathE} Void`],
      byCourse: ["parent Signed", "class Signed", `${mathE} Void`],
      excused: [true, true],
    },
  ])("asks the class teacher or each course's, once $once", ({ row, excused, ...expected }) => {
    expect(status(row, byClass)).toEqual(expected.byClass);
    expect(status(row)).toEqual(expected.byCourse);
    expect([byClass, byCourse].map((rule) => Absence.excused(row, rule))).toEqual(excused);
  });

  it.each([
    { from: 11, gradeLevel: 10, byClassTeacher: true },
    { from: 11, gradeLevel: 11, byClassTeacher: false },
    { from: 11, gradeLevel: undefined, byClassTeacher: false },
    { from: undefined, gradeLevel: 5, byClassTeacher: false },
  ])(
    "has the class teacher sign in Jahrgang $gradeLevel with a limit of $from: $byClassTeacher",
    ({ from, gradeLevel, byClassTeacher }) => {
      expect(
        Absence.ruleFor(
          from === undefined ? {} : { courseTeachersSignFrom: from },
          gradeLevel,
          false,
        ),
      ).toEqual({ ofAge: false, byClassTeacher });
    },
  );
});

// A sealed row pads to a power of two, table name and length included, and may hold 32 KiB.
it.effect.each([
  { missed: "one lesson in one course", courses: 1, lessons: 1, partDays: 1 },
  { missed: "a week in 11 courses", courses: 11, lessons: 4, partDays: 5 },
  // 20 weeks of 40 lessons: a day missed in part has one of them that no absence holds.
  { missed: "a whole term in 14 courses", courses: 14, lessons: 50, partDays: 100 },
])("leaves room in the sealed row for every signature of $missed", (row) =>
  Effect.gen(function* () {
    const ids = Array.from({ length: row.courses }, (_, index) =>
      Course.Id.make(`${String(index).padStart(2, "0")}${"k".repeat(62)}`),
    );

    const lessons = Array.from({ length: row.lessons - 1 }, () => "2026-11-16");
    const [first = mathE, ...others] = ids;
    const missed = (courseId: Course.Id) => missedIn(courseId, "2026-11-16", ...lessons);
    const courses = [missed(first), ...others.map(missed)] as const;

    // Every course has an exam that day.
    const notes = {
      exams: Arr.map(courses, ({ courseId }) => ({
        courseId,
        date: date("2026-11-16"),
        kind: "Lernkontrolle",
        settled: false,
      })),
      partDays: Arr.makeBy(row.partDays, () => date("2026-11-16")),
    };

    const room = Absence.strokesRoom({ courses, ...notes });

    const full = {
      ...signature(2, 1),
      strokes: Signature.Strokes.make(
        `M0 0l${Array.from({ length: Math.floor((room - 5) / 4) }, () => "1 1").join(" ")}`,
      ),
    };

    const json = yield* Tx.canonical(Absence.Row, {
      termId: term,
      days: recorded.days,
      reason: Absence.Reason.make("ü".repeat(Absence.reasonMaxLength)),
      courses,
      ...notes,
      parentSignature: full,
      teacherSignatures: Object.fromEntries(ids.map((courseId) => [courseId, full])),
      classTeacherSignature: full,
    });

    expect(room).toBeGreaterThanOrEqual(720);
    expect(new TextEncoder().encode(json).length + "Absence".length + 4).toBeLessThanOrEqual(
      32_768,
    );
  }),
);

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

  // A row as `"2026-11-16 2026-11-17 | 2026-11-17"`: its lessons' days, then its part days.
  it.each([
    { rule: "a day of an absence saved before part days whole", rows: ["2026-11-16"], is: ["1"] },
    {
      rule: "a day in part, beside a whole one",
      rows: ["2026-11-16 2026-11-17 | 2026-11-17"],
      is: ["1", "1 in part"],
    },
    {
      rule: "a day two absences each missed in part",
      rows: ["2026-11-16 | 2026-11-16", "2026-11-16 | 2026-11-16"],
      is: ["2 in part"],
    },
    {
      rule: "a day whole once a second absence holds the rest",
      rows: ["2026-11-16 | 2026-11-16", "2026-11-16"],
      is: ["2"],
    },
  ])("shows $rule", ({ rows, is }) => {
    // Each absence of another course: one device never holds a course twice on a day.
    const absences = rows.map((text, index) => {
      const [first = "", second = ""] = text.split(" | ");
      const [day = "", ...more] = first.split(" ");
      const courses = [missedIn(index === 0 ? mathE : german, day, ...more)] as const;

      return second === "" ? { courses } : { courses, partDays: [date(second)] as const };
    });

    expect(
      Absence.missedDays(absences).map(
        ({ lessons, inPart }) => `${String(lessons)}${inPart ? " in part" : ""}`,
      ),
    ).toEqual(is);
  });

  it("finds one exam per course and day, and none in a lesson that is off", () => {
    const exam = (course: string, day: string): Timetable.Written => ({
      courseId: Course.Id.make(course),
      date: date(day),
      start: 0,
      end: 1,
      kind: "Klausur",
    });

    const cancelled = { kind: "Cancelled", ...off } as const;

    const written = {
      ...plan,
      lessons: [
        lesson("2026-11-17 de", { exam: exam("de", "2026-11-17") }),
        lesson("2026-11-16 ma", { exam: exam("ma", "2026-11-16") }),
        lesson("2026-11-16 ma", { exam: exam("ma", "2026-11-16") }),
        lesson("2026-11-16 bi", { exam: exam("bi", "2026-11-16"), change: cancelled }),
        lesson("2026-11-16 ku"),
      ],
    };

    expect(Absence.missedExams(written, days("2026-11-16 2026-11-17"))).toEqual([
      { courseId: "ma", date: date("2026-11-16"), kind: "Klausur" },
      { courseId: "de", date: date("2026-11-17"), kind: "Klausur" },
    ]);
  });

  it("adds an absence's lessons over its courses", () => {
    expect(
      Absence.lessons({
        courses: [missedIn(mathE, "2026-11-16", "2026-11-16"), missedIn(german, "2026-11-17")],
      }),
    ).toBe(3);
  });
});

// Two devices that note one day while one of them is offline both send a new row, and neither sees the
// other's before (`Replication.round`), so `absence.record` can't refuse the second.
describe("a lesson two absences hold", () => {
  const monday = { courses: [missedIn(mathE, "2026-11-16", "2026-11-16")] } as const;

  const again = {
    courses: [
      missedIn(mathE, "2026-11-16", "2026-11-16"),
      missedIn(german, "2026-11-16", "2026-11-17"),
    ],
  } as const;

  it("counts once, in the total and on its day", () => {
    expect(Absence.lessonsOf([monday, again])).toBe(4);
    expect(Absence.days([monday, again])).toBe(2);
    expect(Absence.missedDays([monday, again]).map((day) => day.lessons)).toEqual([3, 1]);
  });

  it("changes nothing for absences that share none", () => {
    const tuesday = { courses: [missedIn(mathE, "2026-11-17")] } as const;

    expect(Absence.lessonsOf([monday, tuesday])).toBe(
      Absence.lessons(monday) + Absence.lessons(tuesday),
    );
  });
});

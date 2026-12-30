import { describe, expect, it } from "@effect/vitest";
import {
  CivilTime,
  Course,
  ExamSubjects,
  Grade,
  Homework,
  Notebook,
  Subject,
  Term,
} from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as Option from "effect/Option";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { GradeRefused } from "./GradeRefused.ts";

const notebook = Notebook.Id.make("notebook-lena");
const id = Grade.Id.make("6f1c2a9e-4b7d-4e21-9c3a-0d5e8f7a1b24");
const date = Schema.decodeSync(CivilTime.PlainDate)("2026-10-30");

const held = {
  courses: new Map([
    [
      "ma-1",
      {
        id: "ma-1",
        subjectId: "ma",
        kind: Option.none(),
        ...SubjectMark.named("MA-1", Option.some({ name: "Mathematik", shortName: "MA" })),
        short: "Mathe",
      },
    ],
  ]),
  grades: [
    {
      id,
      courseId: "ma-1",
      termId: "2026-1",
      kind: "Written" as const,
      value: 9,
      date,
      note: undefined,
      endOfTerm: false,
      enteredAt: undefined,
      scale: undefined,
      waiting: false,
    },
  ],
  terms: [],
};

// The args as the outbox stores them: encoded by the mutator's own JSON codec.
const encodeUpdate = Schema.encodeSync(Grade.update.args);

const encodeRecord = Schema.encodeSync(Grade.record.args);
const noteOf = Schema.decodeSync(Grade.Note);

const oral = {
  notebook,
  id: Grade.Id.make("0b7f5c1e-2d3a-4e5f-8a9b-1c2d3e4f5a6b"),
  courseId: Course.Id.make("ma-1"),
  termId: Term.Id.make("2026-1"),
  kind: "Oral",
  value: 11.5,
  date,
} as const;

const recorded = encodeRecord(oral);

const added = Schema.encodeSync(Grade.add.args)({
  ...oral,
  enteredAt: DateTime.makeUnsafe("2026-10-21T16:00:00.000Z"),
  replaces: [],
});

const marked = Schema.encodeSync(ExamSubjects.choose.args)({
  notebook,
  subjectId: Subject.Id.make("ma"),
  examSubject: 4,
});

const markedBefore = Schema.encodeSync(ExamSubjects.mark.args)({
  notebook,
  subjectId: Subject.Id.make("ma"),
  examSubject: 1,
});

const encodeResult = Schema.encodeSync(ExamSubjects.enterResult.args);

describe("GradeRefused.change", () => {
  it.each([
    ["a new grade", Grade.add.name, added, "Neue Note: Mathematik, 11,5"],
    ["a new grade of an older app", Grade.record.name, recorded, "Neue Note: Mathematik, 11,5"],
    [
      "an update with an absent note, stored as null",
      Grade.update.name,
      encodeUpdate({ notebook, id, kind: undefined }),
      "Geändert: Mathematik, 9",
    ],
    [
      "a delete of a grade the device no longer holds",
      Grade.delete.name,
      { notebook, id: "c7e1d2f3-4a5b-4c6d-8e7f-9a0b1c2d3e4f" },
      "Gelöscht: eine Note",
    ],
    [
      "a new value for a grade deleted elsewhere, whose course went with it",
      Grade.update.name,
      { notebook, id: "c7e1d2f3-4a5b-4c6d-8e7f-9a0b1c2d3e4f", value: 12 },
      "Geändert: eine Note, 12",
    ],
    ["a Prüfungsfach", ExamSubjects.choose.name, marked, "Prüfungsfach: Mathematik"],
    [
      "a Prüfungsfach the app before P3 marked",
      ExamSubjects.mark.name,
      markedBefore,
      "Prüfungsfach: Mathematik",
    ],
    [
      "an exam result",
      ExamSubjects.enterResult.name,
      encodeResult({ notebook, subjectId: Subject.Id.make("ma"), points: 11 }),
      "Prüfungsergebnis: Mathematik, 11",
    ],
    [
      "a removed exam result, stored as null",
      ExamSubjects.enterResult.name,
      encodeResult({ notebook, subjectId: Subject.Id.make("ma"), points: null }),
      "Prüfungsergebnis gelöscht: Mathematik",
    ],
    ["another mutator", Homework.delete.name, { notebook, id }, "Eine Änderung"],
  ])("names %s", (_, name, args, line) => {
    expect(GradeRefused.change({ name, args }, held)).toBe(line);
  });
});

it("an edit that hangs on a refused new grade names it, and each card shows its note", () => {
  const refused = Grade.Id.make("c7e1d2f3-4a5b-4c6d-8e7f-9a0b1c2d3e4f");

  const created = {
    name: Grade.record.name,
    args: encodeRecord({ ...oral, id: refused, note: noteOf("Mündliche Prüfung") }),
  };

  const edited = {
    name: Grade.update.name,
    args: encodeUpdate({ notebook, id: refused, note: noteOf("Referat über Euler") }),
  };

  expect([
    GradeRefused.change(edited, { ...held, grades: GradeRefused.withCreated([], created) }),
    GradeRefused.kept(edited),
    GradeRefused.kept(created),
  ]).toEqual(["Geändert: Mathematik, 11,5", "Referat über Euler", "Mündliche Prüfung"]);
});

describe("GradeRefused.canRetry", () => {
  const gone = Grade.Id.make("c7e1d2f3-4a5b-4c6d-8e7f-9a0b1c2d3e4f");

  it.each([
    ["an update of a grade still here", Grade.update.name, encodeUpdate({ notebook, id }), true],
    [
      "an update of a grade deleted since",
      Grade.update.name,
      encodeUpdate({ notebook, id: gone }),
      false,
    ],
    ["a new grade", Grade.record.name, recorded, true],
  ])("offers a retry for %s: %s", (_, name, args, retryable) => {
    expect(GradeRefused.canRetry({ name, args }, held)).toBe(retryable);
  });
});

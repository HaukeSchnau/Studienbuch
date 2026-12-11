import { describe, expect, it } from "@effect/vitest";
import {
  CivilTime,
  Course,
  CourseHistory,
  ExamSubjects,
  Grade,
  Homework,
  Notebook,
  SchoolYear,
  Subject,
  Term,
} from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import * as Option from "effect/Option";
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
        ...SubjectMark.named("MA-1", Option.some({ name: "Mathematik", shortName: "MA" })),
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
      scale: undefined,
      waiting: false,
    },
  ],
  terms: [
    {
      id: "2025-1",
      row: {
        schoolYearId: SchoolYear.Id.make("2025"),
        name: "1. Halbjahr 2025/26",
        dates: {
          start: Schema.decodeSync(CivilTime.PlainDate)("2025-08-01"),
          end: Schema.decodeSync(CivilTime.PlainDate)("2026-01-31"),
        },
      },
    },
  ],
};

// The args as the outbox stores them: encoded by the mutator's own JSON codec.
const encodeUpdate = Schema.encodeSync(Grade.update.args);

const recorded = Schema.encodeSync(Grade.record.args)({
  notebook,
  id: Grade.Id.make("0b7f5c1e-2d3a-4e5f-8a9b-1c2d3e4f5a6b"),
  courseId: Course.Id.make("ma-1"),
  termId: Term.Id.make("2026-1"),
  kind: "Oral",
  value: 11.5,
  date,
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

const recordedTerm = Schema.encodeSync(CourseHistory.record.args)({
  notebook,
  termId: Term.Id.make("2025-1"),
  gradeLevel: 12,
  courseIds: [Course.Id.make("ma-1")],
});

describe("GradeRefused.change", () => {
  it.each([
    ["a new grade", Grade.record.name, recorded, "Neue Note: Mathematik, 11,5"],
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
    [
      "a past term's courses",
      CourseHistory.record.name,
      recordedTerm,
      "Kurse eingetragen: 1. Halbjahr 2025/26",
    ],
    [
      "a removed term the device doesn't know",
      CourseHistory.remove.name,
      { notebook, termId: "2024-1" },
      "Halbjahr entfernt: ein Halbjahr",
    ],
    ["another mutator", Homework.delete.name, { notebook, id }, "Eine Änderung"],
  ])("names %s", (_, name, args, line) => {
    expect(GradeRefused.change({ name, args }, held)).toBe(line);
  });
});

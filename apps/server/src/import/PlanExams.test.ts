import type { TimetableEntry } from "@schnau/webuntis-api/schemas";
import { Course, School } from "@stu/core";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { ImportIds } from "./ImportIds.ts";
import { PlanExams } from "./PlanExams.ts";

const school = School.Id.make("erfunden");
const minute = 60_000;
const at = (hour: number, minutes = 0) => (hour * 60 + minutes) * minute;
const ids = (...courses: ReadonlyArray<string>) => courses.map((id) => Course.Id.make(id));

/** An entry WebUntis marks as an exam. */
const marked = (changes: Partial<TimetableEntry> = {}): TimetableEntry => ({
  ids: [1],
  duration: { start: "2026-11-09T08:00", end: "2026-11-09T09:30" },
  type: "EXAM",
  status: "REGULAR",
  layoutStartPosition: 0,
  layoutWidth: 1000,
  layoutGroup: 0,
  color: "#ffffff",
  notesAll: null,
  icons: ["NOTES"],
  position1: null,
  position2: null,
  position3: null,
  position4: null,
  texts: [],
  lessonText: null,
  lessonInfo: "Klausur",
  substitutionText: null,
  ...changes,
});

/** `MA`'s exam from 8:00 to 9:30 on 9 November, under number 1. */
const row = (
  more: Partial<PlanExams.Row> = {},
  changes: Partial<TimetableEntry> = {},
): PlanExams.Row => ({
  entries: [marked(changes)],
  date: "2026-11-09",
  start: at(8),
  end: at(9, 30),
  ids: [1],
  courses: ids("ma"),
  ...more,
});

/** Each exam as `<course> <date> <start>-<end> <kind>`, times in hours. */
const shown = (rows: ReadonlyArray<PlanExams.Row>) =>
  PlanExams.of(school, rows)
    .map(({ exam: { courseId, date, start, end, kind } }) =>
      [courseId, date, `${start / at(1)}-${end / at(1)}`, kind ?? "?"].join(" "),
    )
    .toSorted();

const idsOf = (...rows: ReadonlyArray<PlanExams.Row>) =>
  PlanExams.of(school, rows).map(({ exam }) => exam.id);

describe("PlanExams.of", () => {
  it.each([
    { name: "an exam in its lesson", rows: [row()], exams: ["ma 2026-11-09 8-9.5 Klausur"] },
    {
      name: "one exam over a break, whichever half says its kind",
      rows: [
        row({ start: at(9, 50), end: at(11), ids: [2] }),
        row({}, { lessonInfo: null, texts: [] }),
      ],
      exams: ["ma 2026-11-09 8-11 Klausur"],
    },
    {
      // As a course whose two groups write apart shows both.
      name: "two exams of one course hours apart",
      rows: [row(), row({ start: at(12), end: at(13), ids: [2] })],
      exams: ["ma 2026-11-09 12-13 Klausur", "ma 2026-11-09 8-9.5 Klausur"],
    },
    {
      name: "an exam of every course that writes it",
      rows: [row({ courses: ids("ma", "ph") })],
      exams: ["ma 2026-11-09 8-9.5 Klausur", "ph 2026-11-09 8-9.5 Klausur"],
    },
    {
      name: "an exam without a word for its kind",
      rows: [row({}, { lessonInfo: "Kapitel 3" })],
      exams: ["ma 2026-11-09 8-9.5 ?"],
    },
    { name: "none for a resit", rows: [row({}, { lessonInfo: "Nachschreibklausur" })], exams: [] },
    {
      // Two entries of one number, of which the second doesn't say it again.
      name: "none for the second half of a resit",
      rows: [
        row({}, { lessonInfo: "Nachtermin" }),
        row({ start: at(9, 40), end: at(10, 40) }, { lessonInfo: null }),
      ],
      exams: [],
    },
    {
      name: "none for the second half of a resit that says only what it is",
      rows: [
        row({}, { lessonInfo: "Nachtermin" }),
        row({ start: at(9, 40), end: at(10, 40) }, { lessonInfo: "Klausur" }),
        // After lunch.
        row({ start: at(11, 40), end: at(12, 40) }, { lessonInfo: null }),
      ],
      exams: [],
    },
    {
      name: "none for a resit in two entries of other numbers, or of none",
      rows: [
        row({ ids: [] }, { lessonInfo: "Nachschreibklausur" }),
        row({ start: at(9, 40), end: at(10, 40), ids: [2] }, { lessonInfo: null }),
      ],
      exams: [],
    },
    {
      name: "the course's own exam hours after a resit, without a word for its kind",
      rows: [
        row({}, { lessonInfo: "Nachtermin" }),
        row({ start: at(12), end: at(13), ids: [2] }, { lessonInfo: "Kapitel 3" }),
      ],
      exams: ["ma 2026-11-09 12-13 ?"],
    },
    {
      name: "the course's own exam right after a resit",
      rows: [
        row({}, { lessonInfo: "Nachtermin" }),
        row({ start: at(9, 40), end: at(10, 40), ids: [2] }),
      ],
      exams: [`ma 2026-11-09 ${at(9, 40) / at(1)}-${at(10, 40) / at(1)} Klausur`],
    },
    {
      name: "none for a resit that only one class's view calls one",
      rows: [row({ entries: [marked(), marked({ notesAll: "Nachtermin" })] })],
      exams: [],
    },
    {
      name: "the same kind whichever text says it first",
      rows: [
        row(
          {},
          {
            lessonInfo: null,
            texts: [
              { type: "LESSON_INFO", text: "Vokabeltest" },
              { type: "LESSON_TEXT", text: "Klausur" },
            ],
          },
        ),
      ],
      exams: ["ma 2026-11-09 8-9.5 Klausur"],
    },
    {
      name: "none for a resit that only another field calls one",
      rows: [
        row({}, { notesAll: "Nachtermin" }),
        row({}, { lessonInfo: null, name: "Nachklausur" }),
      ],
      exams: [],
    },
    { name: "none in a lesson that is off", rows: [row({}, { status: "CANCELLED" })], exams: [] },
  ])("shows $name", ({ rows, exams }) => {
    expect(shown(rows)).toEqual(exams);

    // Whatever order WebUntis answers in.
    const reversed = rows.toReversed().map((each) => ({
      ...each,
      entries: Arr.map(Arr.reverse(each.entries), (entry) => ({
        ...entry,
        texts: entry.texts.toReversed(),
      })),
    }));

    expect(shown(reversed)).toEqual(exams);
  });

  // A student's own notes hang on the id, so what else is there that day or was there before can't change it.
  it("gives an exam its id by course, day and hour alone", () => {
    const second = row({ start: at(12), end: at(13, 30), ids: [2] });
    const [first, other] = idsOf(row(), second);

    expect(first).not.toBe(other);
    expect(idsOf(second, row({ ids: [4711] }))).toEqual([first, other]);
    expect([idsOf(row()), idsOf(second)]).toEqual([[first], [other]]);
    expect(idsOf(row({ date: "2026-11-10" }))).not.toEqual([first]);
    expect(ImportIds.isListedExam(first ?? "")).toBe(false);
  });
});

import { assert, describe, it } from "@effect/vitest";
import { Course, SchoolClass, Term } from "@stu/core";
import { SchoolImport } from "./SchoolImport.ts";

const lesson = (id: string, date: string): SchoolImport.ImportedLesson => ({
  id,
  courseId: Course.Id.make("MA/12"),
  date,
  start: 0,
  end: 1,
  teacherIds: [],
  roomIds: [],
  status: "Regular",
});

const stored: SchoolImport.ImportResult = {
  ...SchoolImport.empty,
  lessons: [lesson("monday", "2026-11-02"), lesson("next-week", "2026-11-09")],
  closures: [{ id: "autumn", name: "Herbstferien", start: "2026-10-12", end: "2026-10-23" }],
  links: [
    { id: "monday", refs: [] },
    { id: "next-week", refs: [] },
    { id: "autumn", refs: [] },
  ],
};

const week = { start: "2026-11-02", end: "2026-11-08" };

describe("SchoolImport.apply", () => {
  const exam = (id: string, course = "MA/12", start = 0): SchoolImport.ImportedExam => ({
    id,
    courseId: Course.Id.make(course),
    date: "2026-11-09",
    start,
    end: start + 1,
  });

  // An unknown subject or a day WebUntis hid keeps every lesson of the day, but not one exam twice.
  it("puts an exam of the class timetables in place of the list's, on a day it can't delete from", () => {
    const before = {
      ...stored,
      // The timetable may lack the second of the day, whose entry it couldn't read.
      exams: [exam("exam-901"), exam("exam-902", "DE/12"), exam("exam-903", "MA/12", 5)],
    };

    const { exams } = SchoolImport.apply(before, { ...SchoolImport.empty, exams: [exam("new")] });

    assert.deepStrictEqual(exams.map(({ id }) => id).toSorted(), ["exam-902", "exam-903", "new"]);
  });

  // Back at a list with a time nobody can read, which is no evidence of what it lacks.
  it("puts an exam of the list in place of the class timetables', on a day it can't delete from", () => {
    const { exams } = SchoolImport.apply(
      { ...stored, exams: [exam("own"), exam("other", "DE/12")] },
      { ...SchoolImport.empty, exams: [exam("exam-901")] },
    );

    assert.deepStrictEqual(exams.map(({ id }) => id).toSorted(), ["exam-901", "other"]);
  });

  // WebUntis's list is complete by itself, whatever the timetables lack.
  it("drops an exam the list lacks on a day with an entry it couldn't attribute", () => {
    const { exams } = SchoolImport.apply(
      { ...stored, exams: [exam("exam-901")] },
      {
        ...SchoolImport.empty,
        covers: [{ rows: "exams", start: "2026-11-09", end: "2026-11-09" }],
        unattributed: [{ date: "2026-11-09", ids: [7] }],
      },
    );

    assert.deepStrictEqual(exams, []);
  });

  it.each([
    {
      name: "replaces the lessons of a week the run read completely",
      covers: [{ rows: "lessons" as const, ...week }],
      unattributed: [],
      lessons: ["next-week", "tuesday"],
    },
    {
      name: "deletes nothing the run didn't read completely",
      covers: [{ rows: "exams" as const, ...week }],
      unattributed: [],
      lessons: ["monday", "next-week", "tuesday"],
    },
    {
      // Monday's entry may be the one no known course claimed.
      name: "keeps the lessons of a day with an entry it couldn't attribute",
      covers: [{ rows: "lessons" as const, ...week }],
      unattributed: [{ date: "2026-11-02", ids: [7] }],
      lessons: ["monday", "next-week", "tuesday"],
    },
  ])("$name", ({ covers, unattributed, lessons }) => {
    const after = SchoolImport.apply(stored, {
      ...SchoolImport.empty,
      lessons: [lesson("tuesday", "2026-11-03")],
      links: [{ id: "tuesday", refs: [] }],
      covers,
      unattributed,
    });

    assert.deepStrictEqual(
      {
        lessons: after.lessons.map(({ id }) => id),
        links: after.links.map(({ id }) => id).filter((id) => id !== "autumn"),
        covers: after.covers,
        unattributed: after.unattributed,
      },
      { lessons, links: lessons, covers: [], unattributed: [] },
    );
  });

  it.each([
    { cover: { start: "2026-08-13", end: "2027-07-07" }, closures: [] },
    { cover: { start: "2026-10-19", end: "2027-07-07" }, closures: ["autumn"] },
  ])("deletes a closure only when one cover holds its whole range", ({ cover, closures }) => {
    const after = SchoolImport.apply(stored, {
      ...SchoolImport.empty,
      covers: [{ rows: "closures", ...cover }],
    });

    assert.deepStrictEqual(
      after.closures.map(({ id }) => id),
      closures,
    );
  });

  const offering = (
    classIds: ReadonlyArray<string>,
    gradeLevels: ReadonlyArray<number>,
    groupKey?: string,
  ): SchoolImport.ImportedOffering => {
    const row = {
      id: "ma@2026-1",
      courseId: Course.Id.make("ma"),
      termId: Term.Id.make("2026-1"),
      gradeLevels,
      classIds: classIds.map((id) => SchoolClass.Id.make(id)),
    };

    return groupKey === undefined ? row : { ...row, groupKey };
  };

  // Enrollment.set reads an offering's grade levels, classes and group, so a choice it accepted
  // must stay one it accepts.
  it.each([
    {
      name: "grade levels and classes only grow",
      kept: offering(["11.1"], [11]),
      incoming: offering(["11.2"], [12]),
      after: offering(["11.1", "11.2"], [11, 12]),
    },
    {
      name: "no classes stays every class",
      kept: offering([], [11]),
      incoming: offering(["11.2"], [11]),
      after: offering([], [11]),
    },
    {
      name: "a course for some classes may open to all",
      kept: offering(["11.1"], [11]),
      incoming: offering([], [11]),
      after: offering([], [11]),
    },
    {
      name: "its elective group stays the one it had",
      kept: offering([], [12], "ma"),
      incoming: offering([], [12], "nw"),
      after: offering([], [12], "ma"),
    },
    {
      name: "a required course doesn't join a group",
      kept: offering([], [12]),
      incoming: offering([], [12], "nw"),
      after: offering([], [12]),
    },
    {
      // A group of one course never holds two chosen ones.
      name: "a required course may become a choice of its own",
      kept: offering([], [12]),
      incoming: offering([], [12], SchoolImport.ownGroup(Course.Id.make("ma"))),
      after: offering([], [12], "ma"),
    },
  ])("widens an offering: $name", ({ kept, incoming, after }) => {
    const state = SchoolImport.apply(
      { ...SchoolImport.empty, offerings: [kept] },
      { ...SchoolImport.empty, offerings: [incoming] },
    );

    assert.deepStrictEqual(state.offerings, [after]);
  });
});

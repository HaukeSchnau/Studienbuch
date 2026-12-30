import { Studienbuch } from "@stu/core";
import { DeviceSchema } from "@stu/sync/client";
import { expect, it } from "vite-plus/test";

/**
 * Every field of a synced table that a released build's views select, with its kind. Store binaries
 * from before views left the migrations read the views their last migration wrote, so until the
 * server's contract minimum excludes them, a field stays and keeps its kind
 * (docs/internals/migrations.md, "Device migrations"). Add new fields here; never remove one.
 */
const released = {
  School: {
    name: "text",
    timeZone: "text",
    state: "text",
    firstGradedLevel: "number",
    courseTeachersSignFrom: "number",
    writtenShareBySubject: "json",
  },
  SchoolYear: {
    name: "text",
    dates: "json",
  },
  Term: {
    schoolYearId: "text",
    name: "text",
    dates: "json",
  },
  Subject: {
    name: "text",
    shortName: "text",
    kind: "text",
  },
  SchoolClass: {
    schoolYearId: "text",
    name: "text",
    gradeLevel: "number",
  },
  Course: {
    name: "text",
    subjectId: "text",
    level: "text",
  },
  CourseOffering: {
    courseId: "text",
    termId: "text",
    gradeLevels: "json",
    classIds: "json",
    groupKey: "text",
    choiceRequired: "boolean",
    teacherIds: "json",
  },
  Teacher: {
    shortName: "text",
    displayName: "text",
  },
  Room: {
    name: "text",
  },
  Closure: {
    name: "text",
    dates: "json",
  },
  WeekLabel: {
    label: "text",
  },
  ImportStatus: {
    observedAt: "text",
    coveredUntil: "text",
  },
  SchoolEnd: {
    endsOn: "text",
  },
  Lesson: {
    courseId: "text",
    date: "text",
    start: "number",
    end: "number",
    teacherIds: "json",
    roomIds: "json",
    status: "text",
    change: "json",
    hasOtherText: "boolean",
  },
  Exam: {
    courseId: "text",
    date: "text",
    start: "number",
    end: "number",
    kind: "text",
  },
  Notebook: {
    schoolId: "text",
  },
  NotebookProfile: {
    displayName: "text",
    adult: "boolean",
  },
  DeviceName: {
    name: "text",
  },
  Enrollment: {
    termId: "text",
    gradeLevel: "number",
    classId: "text",
    courseIds: "json",
  },
  Homework: {
    courseId: "text",
    title: "text",
    description: "text",
    dueOn: "text",
    doneOn: "text",
    attachments: "json",
  },
  Grade: {
    courseId: "text",
    termId: "text",
    kind: "text",
    value: "number",
    date: "text",
    note: "text",
    endOfTerm: "boolean",
    scale: "text",
    enteredAt: "text",
  },
  ExamSubjects: {
    p1: "text",
    p2: "text",
    p3: "text",
    p4: "text",
    p5: "text",
    results: "json",
  },
  CourseHistory: {
    enrollments: "json",
  },
  Absence: {
    termId: "text",
    days: "json",
    reason: "text",
    courses: "json",
    parentSignature: "json",
    teacherSignatures: "json",
    classTeacherSignature: "json",
    exams: "json",
    partDays: "json",
  },
} satisfies Record<string, Record<string, DeviceSchema.Kind>>;

const current = Object.fromEntries(
  Studienbuch.tables.map((table) => [
    table.name,
    Object.fromEntries(
      Object.entries(table.fields).map(([name, field]) => [name, DeviceSchema.kindOf(field)]),
    ),
  ]),
);

it("keeps every field a released build's views read, with its kind", () => {
  const changed = Object.entries(released).flatMap(([table, fields]) =>
    Object.entries(fields).flatMap(([name, kind]) => {
      const now = current[table]?.[name];

      return now === kind ? [] : [`${table}.${name}: ${kind}, now ${now ?? "gone"}`];
    }),
  );

  expect(changed).toEqual([]);
  // A new field fails here until it joins `released`.
  expect(current).toEqual(released);
});

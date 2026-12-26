/**
 * Everything Studienbuch syncs, for the engines: `SyncServer.layer(Studienbuch.schema)` on the
 * server, `DeviceSchema.make(Studienbuch.tables)` for the device's views.
 *
 * `version` is the contract's `schema`. Raise it with any change to a table, a mutator or a
 * membership rule, and commit the new version's snapshot beside the test.
 */
import { Sync } from "@stu/sync";
import { Absence } from "../absences/Absence.ts";
import { ExamSubjects } from "../grades/ExamSubjects.ts";
import { Grade } from "../grades/Grade.ts";
import { Homework } from "../homework/Homework.ts";
import { CourseHistory } from "../notebook/CourseHistory.ts";
import { DeviceName } from "../notebook/DeviceName.ts";
import { Enrollment } from "../notebook/Enrollment.ts";
import { Notebook } from "../notebook/Notebook.ts";
import { NotebookProfile } from "../notebook/NotebookProfile.ts";
import { Closure } from "../school/Closure.ts";
import { Course } from "../school/Course.ts";
import { CourseOffering } from "../school/CourseOffering.ts";
import { Exam } from "../school/Exam.ts";
import { ImportStatus } from "../school/ImportStatus.ts";
import { Lesson } from "../school/Lesson.ts";
import { Room } from "../school/Room.ts";
import { School } from "../school/School.ts";
import { SchoolClass } from "../school/SchoolClass.ts";
import { SchoolEnd } from "../school/SchoolEnd.ts";
import { SchoolYear } from "../school/SchoolYear.ts";
import { Subject } from "../school/Subject.ts";
import { Teacher } from "../school/Teacher.ts";
import { Term } from "../school/Term.ts";
import { WeekLabel } from "../school/WeekLabel.ts";

export * as Studienbuch from "./Studienbuch.ts";

export const version = 24;

export const tables = [
  School.Row,
  SchoolYear.Row,
  Term.Row,
  Subject.Row,
  SchoolClass.Row,
  Course.Row,
  CourseOffering.Row,
  Teacher.Row,
  Room.Row,
  Closure.Row,
  WeekLabel.Row,
  ImportStatus.Row,
  SchoolEnd.Row,
  Lesson.Row,
  Exam.Row,
  Notebook.Row,
  NotebookProfile.Row,
  DeviceName.Row,
  Enrollment.Row,
  Homework.Row,
  Grade.Row,
  ExamSubjects.Row,
  CourseHistory.Row,
  Absence.Row,
] as const;

export const mutators = [
  Homework.create,
  Homework.update,
  Homework.setDone,
  Homework.addPhoto,
  Homework.removePhoto,
  Homework.delete,
  Enrollment.set,
  Enrollment.carry,
  NotebookProfile.set,
  NotebookProfile.update,
  DeviceName.set,
  Grade.enter,
  Grade.add,
  Grade.record,
  Grade.update,
  Grade.delete,
  ExamSubjects.mark,
  ExamSubjects.choose,
  CourseHistory.keep,
  CourseHistory.record,
  CourseHistory.remove,
  CourseHistory.note,
  Absence.record,
  Absence.enter,
  Absence.settleExam,
  Absence.sign,
  Absence.unsign,
  Absence.classTeacherSign,
  Absence.classTeacherUnsign,
  Absence.delete,
  ExamSubjects.enterResult,
] as const;

/**
 * A part of the app whose screens show the refused changes of its mutators, and no others. What the app
 * did by itself (`automatic`) shows nowhere, as the student did nothing that could be refused.
 */
export type RefusalArea = "homework" | "grades" | "absences" | "courseChoice" | "automatic";

/**
 * The area that shows each mutator's refusals. A new mutator fails the typecheck until it names
 * one. The student's name, the kept Kurswahl and the device's name have no screen of their own, so
 * the homework shows theirs. A refused course choice shows on the first start, which asks for it.
 */
const refusalAreas = {
  [Homework.create.name]: "homework",
  [Homework.update.name]: "homework",
  [Homework.setDone.name]: "homework",
  [Homework.addPhoto.name]: "homework",
  [Homework.removePhoto.name]: "homework",
  [Homework.delete.name]: "homework",
  [NotebookProfile.set.name]: "homework",
  [NotebookProfile.update.name]: "homework",
  [DeviceName.set.name]: "homework",
  [CourseHistory.keep.name]: "homework",
  [Enrollment.set.name]: "courseChoice",
  [Enrollment.carry.name]: "automatic",
  [Grade.enter.name]: "grades",
  [Grade.add.name]: "grades",
  [Grade.record.name]: "grades",
  [Grade.update.name]: "grades",
  [Grade.delete.name]: "grades",
  [ExamSubjects.mark.name]: "grades",
  [ExamSubjects.choose.name]: "grades",
  [ExamSubjects.enterResult.name]: "grades",
  [CourseHistory.record.name]: "grades",
  [CourseHistory.remove.name]: "grades",
  [CourseHistory.note.name]: "automatic",
  [Absence.record.name]: "absences",
  [Absence.enter.name]: "absences",
  [Absence.settleExam.name]: "absences",
  [Absence.sign.name]: "absences",
  [Absence.unsign.name]: "absences",
  [Absence.classTeacherSign.name]: "absences",
  [Absence.classTeacherUnsign.name]: "absences",
  [Absence.delete.name]: "absences",
} satisfies Record<(typeof mutators)[number]["name"], RefusalArea>;

const areaByName: ReadonlyMap<string, RefusalArea> = new Map(Object.entries(refusalAreas));

/**
 * Whether `area`'s screens show a refused command. A name this app doesn't know shows with the
 * homework, so no refusal goes unseen.
 */
export const shownIn =
  (area: RefusalArea) =>
  (refused: { readonly name: string }): boolean =>
    (areaByName.get(refused.name) ?? "homework") === area;

/**
 * Every refusal tag a Studienbuch command can end with, such as `"Homework.NotFound"` or
 * `"Sync.NotAllowed"`. A mutator added to `mutators` adds its tags here, and so does the engine.
 */
export type RefusalTag = Sync.RefusalTag<typeof mutators>;

export const schema = Sync.schema({
  version,
  spaceKinds: [Notebook.Space, School.Space, Course.Space],
  tables,
  mutators,
  membership: [Enrollment.courseMembership],
});

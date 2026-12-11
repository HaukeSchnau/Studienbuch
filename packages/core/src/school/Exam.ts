/**
 * Klausur, Lernkontrolle: one dated exam of a course, as the school planned it. It lives in its
 * course's space beside the lessons, so only the students who chose the course receive it. Who
 * sits it stays at the school: a roster never enters a space.
 */
import { Sync } from "@stu/sync";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Course } from "./Course.ts";

export * as Exam from "./Exam.ts";

/** In the Course space. */
export const Row = Sync.table("Exam", {
  class: "readable",
  fields: {
    courseId: Course.Id,
    date: CivilTime.PlainDate,
    start: CivilTime.TimeOfDay,
    end: CivilTime.TimeOfDay,
    /** The school's name for its kind, such as "Klausur Sek2" or "Lernkontrolle". */
    kind: Schema.optional(Schema.String),
  },
  indexes: ["date"],
});

export type Row = Sync.Row<typeof Row>;

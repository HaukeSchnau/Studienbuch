/**
 * The exams a school's class timetables show. WebUntis marks the lesson an exam is written in, so its
 * course, day and time are known without asking who sits it.
 */
import type { TimetableEntry } from "@schnau/webuntis-api/schemas";
import type { Course, School } from "@stu/core";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { ExamWord } from "./ExamWord.ts";
import { ImportIds } from "./ImportIds.ts";
import type { SchoolImport } from "./SchoolImport.ts";
import { WebUntisEntry } from "./WebUntisEntry.ts";
import { WrittenBeside } from "./WrittenBeside.ts";

export * as PlanExams from "./PlanExams.ts";

/** A marked entry with the courses whose exam it is. */
export interface Row {
  /** As each class view shows it, whose notes may differ. */
  readonly entries: Arr.NonEmptyReadonlyArray<TimetableEntry>;
  readonly date: string;
  readonly start: number;
  readonly end: number;
  readonly ids: ReadonlyArray<number>;
  readonly courses: ReadonlyArray<Course.Id>;
}

export const isMarked = (entry: Pick<TimetableEntry, "type">) => entry.type === "EXAM";

/** The words for its kind that the entry's texts hold, whichever fields the school writes them in. */
const wordsOf = (entry: TimetableEntry) =>
  [
    entry.lessonInfo,
    ...WrittenBeside.dropped(entry).map(([, text]) => text),
    entry.lessonText,
    entry.substitutionText,
  ].flatMap((text) => Option.toArray(ExamWord.of(text ?? "")));

/** The halves of an exam over a break stand in two entries. A second exam of the day is further off. */
const pause = 30 * 60_000;

interface Part extends Pick<Row, "date" | "start" | "end" | "ids"> {
  readonly courseId: Course.Id;
  readonly words: ReadonlyArray<string>;
}

const byStart: Order.Order<Part> = Order.combine(
  Order.mapInput(Order.Number, ({ start }: Part) => start),
  Order.mapInput(Arr.makeOrder(Order.Number), ({ ids }: Part) => ids),
);

/** The parts of one course on one day, each exam with those that belong to it. */
const together = (parts: ReadonlyArray<Part>) => {
  const exams: Array<Arr.NonEmptyArray<Part>> = [];

  for (const part of Arr.sort(parts, byStart)) {
    const last = exams[exams.length - 1];

    if (last !== undefined && part.start <= Math.max(...last.map(({ end }) => end)) + pause) {
      last.push(part);
    } else {
      exams.push([part]);
    }
  }

  return exams;
};

/**
 * Without the parts of a resit, of which only one may be called one: the others have its number, or stand
 * beside it without a word for their kind.
 */
const withoutResits = (parts: ReadonlyArray<Part>) => {
  const resits = parts.filter(({ words }) => words.includes(ExamWord.resit));
  const numbers = new Set(resits.flatMap(({ ids }) => ids));

  const isBeside = ({ start, end }: Part) =>
    resits.some((resit) => start <= resit.end + pause && resit.start <= end + pause);

  return parts.filter(
    (part) =>
      !resits.includes(part) &&
      !part.ids.some((id) => numbers.has(id)) &&
      (part.words.length > 0 || !isBeside(part)),
  );
};

/**
 * The exams of `rows` and the entries each came from. Each course an entry names has one. A lesson that is
 * off holds none, and a resit is for a few, so the course doesn't show it.
 */
export const of = (
  school: School.Id,
  rows: ReadonlyArray<Row>,
): ReadonlyArray<{
  readonly exam: SchoolImport.ImportedExam;
  readonly entries: ReadonlyArray<Pick<Row, "date" | "ids">>;
}> => {
  const parts = rows.flatMap(({ entries, courses, ...row }): ReadonlyArray<Part> => {
    if (entries.every((entry) => WebUntisEntry.status(entry) === "Cancelled")) return [];

    const words = entries.flatMap(wordsOf);

    return courses.map((courseId) => ({ ...row, courseId, words }));
  });

  return Object.values(Arr.groupBy(parts, ({ courseId, date }) => `${courseId} ${date}`)).flatMap(
    (ofDay) =>
      together(withoutResits(ofDay)).map((each) => {
        const [{ courseId, date, start }] = each;
        const words = new Set(each.flatMap((part) => part.words));
        const kind = ExamWord.all.find((word) => words.has(word));

        const exam = {
          id: ImportIds.exam(school, courseId, date, start),
          courseId,
          date,
          start,
          end: Math.max(...each.map(({ end }) => end)),
        };

        return { exam: kind === undefined ? exam : { ...exam, kind }, entries: each };
      }),
  );
};

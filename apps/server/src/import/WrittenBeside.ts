/**
 * Where a school writes words beside its lessons that no row shows, in counts: which of WebUntis's
 * text fields it uses, and whether a field stands beside every lesson anyway. They decide which
 * fields may mark a lesson (`Lesson.Row.hasOtherText`). The words themselves go nowhere.
 */
import type { TimetableEntry } from "@schnau/webuntis-api/schemas";
import * as Arr from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { WebUntisEntry } from "./WebUntisEntry.ts";

export * as WrittenBeside from "./WrittenBeside.ts";

/** The words of `text` as a profile compares them, without spaces, dashes and other signs. */
const wordsOf = (text: string) =>
  SchoolProfile.comparable(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Whether `texts` hold a word beyond the short names of the entry's own teachers. */
export const hasWords = (entry: TimetableEntry, texts: ReadonlyArray<string>) => {
  const { current, removed } = WebUntisEntry.names(entry, "TEACHER");
  const named = new Set([...current, ...removed].flatMap(wordsOf));

  return texts.flatMap(wordsOf).some((word) => !named.has(word));
};

/** The texts of each field the import drops, by the name the counts give it. */
const fields = {
  notesAll: ({ notesAll }: TimetableEntry) => [notesAll ?? ""],
  lessonInfo: ({ lessonInfo }: TimetableEntry) => [lessonInfo ?? ""],
  texts: ({ texts }: TimetableEntry) => texts.map(({ text }) => text),
  info: ({ position1, position2, position3, position4 }: TimetableEntry) =>
    [position1, position2, position3, position4].flatMap((position) =>
      (position ?? []).flatMap(({ current }) =>
        current?.type === "INFO" ? [current.shortName, current.longName] : [],
      ),
    ),
  statusDetail: ({ statusDetail }: TimetableEntry) =>
    Predicate.isString(statusDetail) ? [statusDetail] : [],
};

const Lessons = { changed: Schema.Int, planned: Schema.Int };

export const Counts = Schema.Struct({
  /** The lessons read. One with a row for each of two teachers counts twice. */
  lessons: Schema.Struct(Lessons),
  /** The weeks of each class that hold a lesson. */
  classWeeks: Schema.Int,
  /** By field, the lessons with words in it, and the class weeks where every lesson has some. */
  fields: Schema.Record(Schema.String, Schema.Struct({ ...Lessons, fullWeeks: Schema.Int })),
});

export type Counts = typeof Counts.Type;

/** An entry with its ISO week and the classes it is taught to, of those the import reads. */
export interface Row {
  readonly entry: TimetableEntry;
  readonly week: string;
  readonly classIds: ReadonlyArray<number>;
}

const lessonsOf = (rows: ReadonlyArray<Row>) => {
  const planned = rows.filter(({ entry }) => WebUntisEntry.status(entry) === "Regular").length;

  return { changed: rows.length - planned, planned };
};

export const count = (rows: ReadonlyArray<Row>): Counts => {
  const classWeeks = Object.values(
    Arr.groupBy(
      rows.flatMap((row) =>
        Arr.dedupe(row.classIds).map((id) => ({ key: `${id} ${row.week}`, row })),
      ),
      ({ key }) => key,
    ),
  );

  return {
    lessons: lessonsOf(rows),
    classWeeks: classWeeks.length,
    fields: Record.map(fields, (textsOf) => {
      const written = new Set(rows.filter(({ entry }) => hasWords(entry, textsOf(entry))));

      return {
        ...lessonsOf([...written]),
        fullWeeks: classWeeks.filter((week) => week.every(({ row }) => written.has(row))).length,
      };
    }),
  };
};

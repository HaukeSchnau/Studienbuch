/**
 * Where a school writes words beside its lessons that no row shows, in counts: which of WebUntis's
 * text fields it uses, and whether a field stands beside every lesson anyway. They decide which
 * fields may mark a lesson (`Lesson.Row.hasOtherText`). The words themselves go nowhere.
 */
import type { TimetableEntry } from "@schnau/webuntis-api/schemas";
import * as Arr from "effect/Array";
import * as Predicate from "effect/Predicate";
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

const isString = Predicate.isString;

/** The fields the import drops, which count as 0 where nobody uses them. */
const known = ["notesAll", "lessonInfo", "info", "statusDetail", "name"];

/** The texts the import drops, each with its field. `texts` holds several kinds, told by a code. */
export const dropped = (
  entry: TimetableEntry,
): ReadonlyArray<readonly [field: string, text: string]> => [
  ["notesAll", entry.notesAll ?? ""],
  ["lessonInfo", entry.lessonInfo ?? ""],
  ["statusDetail", isString(entry.statusDetail) ? entry.statusDetail : ""],
  ["name", isString(entry.name) ? entry.name : ""],
  ...entry.texts.map(
    ({ type, text }) => [`texts ${/^[A-Z_]+$/u.test(type) ? type : "other"}`, text] as const,
  ),
  ...[entry.position1, entry.position2, entry.position3, entry.position4].flatMap((position) =>
    (position ?? [])
      .flatMap(({ current, removed }) => [current, removed])
      .flatMap((each) =>
        each?.type === "INFO"
          ? [each.shortName, each.longName, each.displayName, each.displayNameLabel ?? ""].map(
              (text) => ["info", text] as const,
            )
          : [],
      ),
  ),
];

/** The fields with words of their own, not those that repeat the entry's substitution text. */
const writtenIn = (entry: TimetableEntry): ReadonlySet<string> => {
  const { comparable } = SchoolProfile;
  const shown = comparable(entry.substitutionText ?? "");

  return new Set(
    dropped(entry).flatMap(([field, text]) =>
      comparable(text) !== shown && hasWords(entry, [text]) ? [field] : [],
    ),
  );
};

const Rows = { changed: Schema.Int, planned: Schema.Int };

export const Counts = Schema.Struct({
  /** WebUntis's rows. A lesson of two teachers can have two. */
  rows: Schema.Struct(Rows),
  /** The class weeks read whole that hold a row. */
  classWeeks: Schema.Int,
  /** By field, the rows with words in it, and the class weeks where every row has some. */
  fields: Schema.Record(Schema.String, Schema.Struct({ ...Rows, fullWeeks: Schema.Int })),
});

export type Counts = typeof Counts.Type;

/** An entry with its ISO week and those of its classes whose view of the week was read whole. */
export interface Row {
  readonly entry: TimetableEntry;
  readonly week: string;
  readonly classIds: ReadonlyArray<number>;
}

const rowsOf = (rows: ReadonlyArray<Row>) => {
  const planned = rows.filter(({ entry }) => WebUntisEntry.status(entry) === "Regular").length;

  return { changed: rows.length - planned, planned };
};

export const count = (rows: ReadonlyArray<Row>): Counts => {
  const written = new Map(rows.map((row) => [row, writtenIn(row.entry)]));

  const classWeeks = Object.values(
    Arr.groupBy(
      rows.flatMap((row) =>
        Arr.dedupe(row.classIds).map((id) => ({ key: `${id} ${row.week}`, row })),
      ),
      ({ key }) => key,
    ),
  );

  const fields = Arr.dedupe([...known, ...[...written.values()].flatMap((each) => [...each])]);

  return {
    rows: rowsOf(rows),
    classWeeks: classWeeks.length,
    fields: Object.fromEntries(
      fields.map((field) => {
        const has = (row: Row) => written.get(row)?.has(field) === true;

        return [
          field,
          {
            ...rowsOf(rows.filter(has)),
            fullWeeks: classWeeks.filter((week) => week.every(({ row }) => has(row))).length,
          },
        ];
      }),
    ),
  };
};

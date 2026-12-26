/** Fach: Mathematik, Deutsch. Courses name the subject they teach. */
import { Ids, Sync } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";

export * as Subject from "./Subject.ts";

export const Id = Ids.Id.pipe(Schema.brand("SubjectId"));

export type Id = typeof Id.Type;

/**
 * Which of Niedersachsen's Oberstufe subjects (VO-GO Anlage 2) a school's subject is. Two subjects
 * of one kind are one Fach to the Abitur, as IGS Lilienthal's `MA1` in Jahrgang 12 and `MA23` in
 * 13 are. `Ethics` is Werte und Normen, `Drama` Darstellendes Spiel.
 */
export const Kind = Schema.Literals([
  "German",
  "English",
  "French",
  "Latin",
  "Spanish",
  "Art",
  "Music",
  "Drama",
  "Politics",
  "History",
  "Geography",
  "Religion",
  "Ethics",
  "Philosophy",
  "Mathematics",
  "Biology",
  "Chemistry",
  "Physics",
  "ComputerScience",
  "Seminar",
  "Sport",
]);

export type Kind = typeof Kind.Type;

/** In the School space. */
export const Row = Sync.table("Subject", {
  class: "readable",
  fields: {
    /** Such as "Mathematik". */
    name: Schema.String,
    /** Such as "MA". */
    shortName: Schema.String,
    /**
     * A {@link Kind}, where the school's profile names one. A string on the wire, so a kind added
     * later reaches an app that doesn't know it as no kind rather than as a row it can't read.
     */
    kind: Schema.optional(Schema.String),
  },
});

export type Row = Sync.Row<typeof Row>;

const decodeKind = Schema.decodeUnknownOption(Kind);

/** The subject's kind, if its school names one this app knows. */
export const kindOf = (row: Pick<Row, "kind">): Option.Option<Kind> =>
  Option.flatMap(Option.fromUndefinedOr(row.kind), decodeKind);

/** Each subject's kind, of those that have one, as `ExamSubjects.ofFach` takes them. */
export const kinds = (
  subjects: ReadonlyMap<string, Pick<Row, "kind">>,
): ReadonlyMap<string, Kind> =>
  new Map(
    [...subjects].flatMap(([id, row]) =>
      Option.toArray(Option.map(kindOf(row), (kind) => [id, kind] as const)),
    ),
  );

/** Also without what stands before the number, as in "MA-1". */
const withoutNumber = (name: string) => name.trim().replace(/[\s\d_-]+$/u, "");

/**
 * What the subjects of one Fach share at a school that numbers them by course, as WebUntis does:
 * `MA1`, `MA23` and `ma2` are all "ma". Two courses are of the same subject when these agree. The
 * long names don't tell, since IGS Lilienthal gives Sport and Sporttheorie the same one, and a
 * {@link Kind} is only known where the profile names it.
 */
export const letters = (row: Pick<Row, "name" | "shortName">): string =>
  (withoutNumber(row.shortName) || withoutNumber(row.name) || row.name).toLowerCase();

const shortestFirst = Order.combine(
  Order.mapInput(Order.Number, (name: string) => name.length),
  Order.String,
);

/** The words all names begin with, such as "Seminarfach" of "Seminarfach Klima" and "Seminarfach Film". */
const sharedWords = (names: ReadonlyArray<string>) => {
  const [first = [], ...others] = names.map((name) => name.split(" "));
  const differs = first.findIndex((word, at) => others.some((other) => other[at] !== word));

  return first.slice(0, differs < 0 ? first.length : differs).join(" ");
};

/**
 * The one name for subjects that share their {@link letters}, without its number: the shortest that
 * begins them all, else the words they share, else the letters. A name only one of them has would hide
 * the others from their students.
 */
export const sharedName = (rows: ReadonlyArray<Pick<Row, "name" | "shortName">>): string => {
  const names = Arr.sort(
    rows.map(({ name }) => withoutNumber(name) || name),
    shortestFirst,
  );

  const [shortest = ""] = names;

  if (names.every((name) => name.startsWith(shortest))) return shortest;

  return sharedWords(names) || (rows[0] === undefined ? "" : letters(rows[0]).toUpperCase());
};

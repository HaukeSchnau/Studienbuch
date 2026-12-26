/** Halbjahr or Semester: a half of the school year, which course choices and grades belong to. */
import { Ids, Sync, type Tx } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { SchoolYear } from "./SchoolYear.ts";

export * as Term from "./Term.ts";

export const Id = Ids.Id.pipe(Schema.brand("TermId"));

export type Id = typeof Id.Type;

/** In the School space. A published term is never deleted, because enrollments name it. */
export const Row = Sync.table("Term", {
  class: "readable",
  fields: {
    schoolYearId: SchoolYear.Id,
    /** Such as "Winter 2026/27". */
    name: Schema.String,
    dates: CivilTime.DateRange,
  },
});

export type Row = Sync.Row<typeof Row>;

/** The term a date falls in, such as today's, whose enrollment lists the courses to choose from. */
export const containing = <T extends { readonly row: Pick<Row, "dates"> }>(
  terms: ReadonlyArray<T>,
  date: CivilTime.PlainDate,
): Option.Option<T> => Arr.findFirst(terms, ({ row }) => CivilTime.contains(row.dates, date));

/** Whether the term has begun by `date`, also once it is over. */
export const hasBegun = ({ dates }: Pick<Row, "dates">, date: CivilTime.PlainDate): boolean =>
  CivilTime.order(dates.start, date) <= 0;

/**
 * The term a screen shows of `terms`, such as the terms with a course choice: `wanted` when it is
 * one of them, else the one that holds `today`, else the latest that began before it, else the
 * first.
 */
export const shown = <T extends { readonly id: string; readonly dates: CivilTime.DateRange }>(
  terms: ReadonlyArray<T>,
  today: CivilTime.PlainDate,
  wanted: string | undefined,
): Option.Option<T> =>
  Arr.findFirst(terms, (each) => each.id === wanted).pipe(
    Option.orElse(() => Arr.findFirst(terms, (each) => CivilTime.contains(each.dates, today))),
    Option.orElse(() =>
      Arr.findLast(terms, (each) => CivilTime.order(each.dates.start, today) <= 0),
    ),
    Option.orElse(() => Arr.head(terms)),
  );

/**
 * The term of `term`'s school year that ended last before it began, such as the first Halbjahr for
 * the second, whose course choice the second starts from. `None` for a school year's first term.
 */
export const previous = (
  terms: ReadonlyArray<Tx.Entry<Row>>,
  term: Tx.Entry<Row>,
): Option.Option<Tx.Entry<Row>> =>
  Arr.last(
    terms
      .filter(
        ({ row }) =>
          row.schoolYearId === term.row.schoolYearId &&
          CivilTime.order(row.dates.end, term.row.dates.start) < 0,
      )
      .sort((a, b) => CivilTime.order(a.row.dates.end, b.row.dates.end)),
  );

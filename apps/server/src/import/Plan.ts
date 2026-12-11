/**
 * Which views a run reads (m2-import-path.md, section 1). The run's reader and the import ask the
 * same question here, so an import over a run's snapshot never asks for a view the run didn't read.
 */
import { CivilTime, SchoolYear } from "@stu/core";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ImportIds } from "./ImportIds.ts";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import type { SchoolImport } from "./SchoolImport.ts";

export * as Plan from "./Plan.ts";

/** Days a run reads of its school year: four weeks. */
export const windowDays = 28;

/**
 * Days from the day a run first misses a known class in the directory until its lessons may go.
 * Two, so a directory that drops a class for a few hours deletes nothing even across a night,
 * while a class WebUntis deleted keeps its lessons for two days at most.
 */
export const unlistedDays = 2;

/**
 * The WebUntis ids of the views a run reads: the directory's classes of the profile's grade levels
 * and every other listed one the import knew this year (ids are a year's). A known class the
 * directory lacks has no name to file its entries by, so it isn't read; it is `held`, and no lesson
 * goes, until `unlistedDays` after a run first missed it, in case the directory only blinked.
 */
export const classes = (input: {
  readonly profile: SchoolProfile.SchoolProfile;
  readonly previous: SchoolImport.ImportResult;
  readonly directory: ReadonlyArray<{ readonly id: number; readonly shortName: string }>;
  readonly schoolYear: SchoolYear.Id;
  /** The window's first day. */
  readonly today: CivilTime.PlainDate;
}) => {
  const { profile, previous, schoolYear } = input;

  const termsOfYear = new Set(
    previous.terms.flatMap(({ id, schoolYearId }) => (schoolYearId === schoolYear ? [id] : [])),
  );

  const ofYear = new Set<string>([
    ...previous.offerings.flatMap(({ courseId, termId }) =>
      termsOfYear.has(termId) ? [courseId] : [],
    ),
    ...previous.classes.flatMap(({ id, schoolYearId }) =>
      schoolYearId === schoolYear ? [id] : [],
    ),
  ]);

  const known = previous.links.flatMap((link) =>
    ofYear.has(link.id)
      ? link.refs.flatMap((ref) =>
          ref._tag === "Resource" && ref.type === "CLASS" ? [ref.id] : [],
        )
      : [],
  );

  const listed = input.directory.flatMap(({ id, shortName }) =>
    Option.isSome(SchoolProfile.gradeLevelRead(profile, profile.classify(shortName))) ? [id] : [],
  );

  const inDirectory = new Set(input.directory.map(({ id }) => id));
  const since = new Map(previous.unlisted.map((each) => [each.id, each.since]));
  const today = CivilTime.format(input.today);
  const released = CivilTime.format(CivilTime.addDays(input.today, -unlistedDays));

  // A held class stays held while a run rebuilds its courses' links from the other classes' views.
  const stillHeld = previous.unlisted.flatMap(({ id, since }) => (released < since ? [id] : []));

  const unlisted = Arr.dedupe([...known, ...stillHeld].filter((id) => !inDirectory.has(id)))
    .toSorted((a, b) => a - b)
    .map((id) => ({ id, since: since.get(id) ?? today }));

  return {
    views: Arr.dedupe([...listed, ...known.filter((id) => inDirectory.has(id))]).toSorted(
      (a, b) => a - b,
    ),
    unlisted,
    held: unlisted.some((each) => released < each.since),
  };
};

/** The WebUntis ids of the students whose own views the nightly run reads, in id order. */
export const students = (
  profile: SchoolProfile.SchoolProfile,
  directory: ReadonlyArray<
    Parameters<typeof SchoolProfile.readsStudent>[1] & {
      readonly student: { readonly id: number };
    }
  >,
) =>
  Arr.dedupe(
    directory.flatMap((each) =>
      SchoolProfile.readsStudent(profile, each) ? [each.student.id] : [],
    ),
  ).toSorted((a, b) => a - b);

/**
 * Two WebUntis years fall into one year of the profile's calendar, one spans two of them, or one's
 * dates don't read, so their rows could share ids.
 */
export class CalendarMismatch extends Schema.TaggedError<
  CalendarMismatch,
  { readonly brand: unique symbol }
>()("Plan.CalendarMismatch", {}) {}

const decodeDate = Schema.decodeOption(CivilTime.PlainDate);
const later = Order.max(CivilTime.order);
const earlier = Order.min(CivilTime.order);

/**
 * The listed years with their dates and ids, in order, unless every listed year doesn't fall into
 * its own year of `calendar`.
 */
const datedYears = <
  Year extends { readonly dateRange: { readonly start: string; readonly end: string } },
>(
  years: ReadonlyArray<Year>,
  calendar: SchoolYear.Calendar,
) => {
  const dated = years.flatMap((year) => {
    const start = decodeDate(year.dateRange.start.slice(0, 10));
    const end = decodeDate(year.dateRange.end.slice(0, 10));

    return Option.isSome(start) && Option.isSome(end)
      ? [
          {
            year,
            start: start.value,
            end: end.value,
            id: SchoolYear.around(start.value, calendar).id,
          },
        ]
      : [];
  });

  const fits =
    dated.length === years.length &&
    new Set(dated.map(({ id }) => id)).size === dated.length &&
    dated.every(({ id, end }) => SchoolYear.around(end, calendar).id === id);

  return fits
    ? Result.succeed(dated.toSorted((a, b) => CivilTime.order(a.start, b.start)))
    : Result.fail(CalendarMismatch.make());
};

/** The days a run reads of a year: `windowDays` from `first`, within the year. */
const windowOf = <Year>(
  {
    year,
    id,
    start,
    end,
  }: { year: Year; id: SchoolYear.Id; start: CivilTime.PlainDate; end: CivilTime.PlainDate },
  from: CivilTime.PlainDate,
) => {
  const first = later(from, start);

  return {
    year,
    id,
    dates: { start, end },
    first,
    last: earlier(CivilTime.addDays(first, windowDays - 1), end),
  };
};

/**
 * The WebUntis school year a run reads: the one that holds `today`, else the first that starts
 * after it, so the coming year is read as soon as WebUntis lists it. It reads `windowDays` from
 * the later of `today` and the year's first day, within the year. None between years when
 * WebUntis lists no coming one yet. Every listed year must fall into its own year of `calendar`.
 */
export const schoolYear = <
  Year extends { readonly dateRange: { readonly start: string; readonly end: string } },
>(
  years: ReadonlyArray<Year>,
  today: CivilTime.PlainDate,
  calendar: SchoolYear.Calendar,
) =>
  Result.map(datedYears(years, calendar), (dated) =>
    Option.map(
      Arr.findFirst(dated, ({ end }) => CivilTime.order(today, end) <= 0),
      (year) => windowOf(year, today),
    ),
  );

/** Days before a year's second Halbjahr that the read of its Halbjahre starts. */
export const pastLead = 14;

/**
 * The year whose Halbjahre a nightly run reads once (past-terms.md, section 1): the one it reads,
 * else the one before, while a Halbjahr of it began without an offering and no run read it. Term
 * rows prove nothing: an import writes both. The window straddles the second Halbjahr's start.
 */
export const pastYear = <
  Year extends { readonly dateRange: { readonly start: string; readonly end: string } },
>(
  years: ReadonlyArray<Year>,
  today: CivilTime.PlainDate,
  calendar: SchoolYear.Calendar,
  state: {
    readonly offerings: ReadonlyArray<{ readonly termId: string }>;
    readonly pastRead: ReadonlyArray<SchoolYear.Id>;
  },
) => {
  const dated = Result.getOrElse(datedYears(years, calendar), () => []);
  const read = dated.findIndex(({ end }) => CivilTime.order(today, end) <= 0);
  const offered = new Set<string>(state.offerings.map(({ termId }) => termId));
  const before = (date: CivilTime.PlainDate) => CivilTime.order(date, today) < 0;

  return Arr.findFirst(read < 0 ? [] : [dated[read], dated[read - 1]], (year) => {
    if (year === undefined || state.pastRead.includes(year.id)) return Option.none();

    const { halves } = SchoolYear.around(year.start, calendar);
    const window = windowOf(year, CivilTime.addDays(halves[1].dates.start, -pastLead));

    // As the import dates the year's terms, which leaves out a half the year doesn't reach.
    const missing = halves.some(({ number, dates }) => {
      const start = later(dates.start, year.start);

      return (
        CivilTime.order(start, earlier(dates.end, year.end)) <= 0 &&
        before(start) &&
        !offered.has(ImportIds.term(year.id, number))
      );
    });

    return missing && before(window.first) ? Option.some(window) : Option.none();
  });
};

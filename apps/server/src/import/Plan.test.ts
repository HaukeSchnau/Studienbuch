import { assert, describe, it } from "@effect/vitest";
import { CivilTime, SchoolYear, Term } from "@stu/core";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Plan } from "./Plan.ts";

const decodeDate = Schema.decodeEffect(CivilTime.PlainDate);

const year = (id: number, start: string, end: string) => ({
  id,
  dateRange: { start: `${start}T00:00:00`, end: `${end}T00:00:00` },
});

// IGS's years as WebUntis lists them in the pinned corpus: 42 days of summer between the last two.
const igs = [
  year(10, "2026-08-13", "2027-07-07"),
  year(7, "2025-08-14", "2026-07-01"),
  year(6, "2024-08-05", "2025-07-02"),
];

/** The year `Plan.schoolYear` reads on `today`, with its id and days, or why it reads none. */
const chosen = (
  years: ReadonlyArray<ReturnType<typeof year>>,
  today: string,
  calendar = SchoolYear.usual,
) =>
  Effect.map(decodeDate(today), (date) =>
    Result.match(Plan.schoolYear(years, date, calendar), {
      onFailure: (mismatch): Chosen => mismatch._tag,
      onSuccess: Option.match({
        onNone: (): Chosen => "BetweenYears",
        onSome: ({ year: { id }, id: yearId, first, last }): Chosen => ({
          webUntisId: id,
          id: yearId,
          first: CivilTime.format(first),
          last: CivilTime.format(last),
        }),
      }),
    }),
  );

type Chosen =
  | string
  | {
      readonly webUntisId: number;
      readonly id: string;
      readonly first: string;
      readonly last: string;
    };

describe("Plan.schoolYear", () => {
  it.effect.each([
    {
      when: "in the year, four weeks from today",
      today: "2026-11-18",
      reads: { webUntisId: 10, id: "2026", first: "2026-11-18", last: "2026-12-15" },
    },
    {
      when: "at the year's end, up to its last school day",
      today: "2026-06-20",
      reads: { webUntisId: 7, id: "2025", first: "2026-06-20", last: "2026-07-01" },
    },
    {
      when: "in the gap, the coming year's first four weeks",
      today: "2026-07-02",
      reads: { webUntisId: 10, id: "2026", first: "2026-08-13", last: "2026-09-09" },
    },
  ])("reads $when", ({ today, reads }) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* chosen(igs, today), reads);
    }),
  );

  it.effect("reads nothing in the gap before WebUntis lists the coming year", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        [yield* chosen(igs.slice(1), "2026-07-02"), yield* chosen(igs.slice(1), "2026-08-13")],
        ["BetweenYears", "BetweenYears"],
      );
    }),
  );

  it.effect("switches years at midnight when they touch", () =>
    Effect.gen(function* () {
      const touching = [year(2, "2026-08-01", "2027-07-31"), year(1, "2025-08-01", "2026-07-31")];

      assert.deepStrictEqual(
        [yield* chosen(touching, "2026-07-31"), yield* chosen(touching, "2026-08-01")],
        [
          { webUntisId: 1, id: "2025", first: "2026-07-31", last: "2026-07-31" },
          { webUntisId: 2, id: "2026", first: "2026-08-01", last: "2026-08-28" },
        ],
      );
    }),
  );

  it.effect("refuses years the profile's calendar can't tell apart, whichever it would read", () =>
    Effect.gen(function* () {
      // Starting on 27 July, the year spans two of the usual calendar's years.
      const fromJuly = [year(11, "2027-07-27", "2028-07-05"), ...igs];
      const twoInOne = [year(12, "2027-02-01", "2027-07-07"), year(10, "2026-08-13", "2027-01-31")];
      const unreadable = [year(13, "2027-08-12", "next summer"), ...igs];
      const turningOn20July = { ...SchoolYear.usual, start: { month: 7, day: 20 } };

      assert.deepStrictEqual(
        [
          yield* chosen(fromJuly, "2026-11-18"),
          yield* chosen(twoInOne, "2026-11-18"),
          yield* chosen(unreadable, "2026-11-18"),
          yield* chosen(fromJuly, "2026-11-18", turningOn20July),
        ],
        [
          "Plan.CalendarMismatch",
          "Plan.CalendarMismatch",
          "Plan.CalendarMismatch",
          { webUntisId: 10, id: "2026", first: "2026-11-18", last: "2026-12-15" },
        ],
      );
    }),
  );
});

describe("Plan.pastYear", () => {
  const offered = (...terms: ReadonlyArray<string>) =>
    terms.map((termId) => ({ termId: Term.Id.make(termId) }));

  it.effect.each([
    {
      when: "last year, which no run read, across its second Halbjahr's start",
      today: "2026-11-18",
      offerings: ["2026-1"],
      read: [],
      reads: { id: "2025", first: "2026-01-18", last: "2026-02-14" },
    },
    {
      when: "last year again while one of its Halbjahre has no offering",
      today: "2026-11-18",
      offerings: ["2025-1", "2026-1"],
      read: [],
      reads: { id: "2025", first: "2026-01-18", last: "2026-02-14" },
    },
    {
      when: "nothing once both of last year's Halbjahre have offerings",
      today: "2026-11-18",
      offerings: ["2025-1", "2025-2", "2026-1"],
      read: [],
      reads: "none",
    },
    {
      when: "nothing once a run read last year, even if a Halbjahr found nothing",
      today: "2026-11-18",
      offerings: ["2025-1", "2026-1"],
      read: ["2025"],
      reads: "none",
    },
    {
      when: "this year first, for a school first imported in its second Halbjahr",
      today: "2027-03-01",
      offerings: ["2026-2"],
      read: [],
      reads: { id: "2026", first: "2027-01-18", last: "2027-02-14" },
    },
    {
      when: "then last year",
      today: "2027-03-01",
      offerings: ["2026-2"],
      read: ["2026"],
      reads: { id: "2025", first: "2026-01-18", last: "2026-02-14" },
    },
    {
      when: "nothing two years back",
      today: "2027-03-01",
      offerings: ["2026-1", "2026-2"],
      read: ["2025"],
      reads: "none",
    },
    {
      when: "nothing of a Halbjahr without offerings whose window lies ahead",
      today: "2026-08-20",
      offerings: ["2025-1", "2025-2"],
      read: [],
      reads: "none",
    },
  ])("reads $when", ({ today, offerings, read, reads }) =>
    Effect.gen(function* () {
      const past = Plan.pastYear(igs, yield* decodeDate(today), SchoolYear.usual, {
        offerings: offered(...offerings),
        pastRead: read.map((id) => SchoolYear.Id.make(id)),
      });

      assert.deepStrictEqual(
        Option.match(past, {
          onNone: () => "none",
          onSome: ({ id, first, last }) => ({
            id,
            first: CivilTime.format(first),
            last: CivilTime.format(last),
          }),
        }),
        reads,
      );
    }),
  );
});

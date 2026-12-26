import { describe, expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { GradeInput } from "./GradeInput.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

// The winter term up to Monday, 16 November 2026.
const days = { range: { start: date("2026-08-01"), end: date("2026-11-16") } };

const end = date("2027-01-29");

const filled = {
  kind: "Oral",
  value: 10.5,
  date: date("2026-10-21"),
  note: "  ",
  endOfTerm: false,
} as const;

const current: GradeInput.Current = {
  kind: "Written",
  value: 9,
  date: date("2026-10-30"),
  note: "Funktionen",
  endOfTerm: false,
};

describe("GradeInput.decode", () => {
  it("decodes a filled sheet, with a blank note as none", () => {
    expect(GradeInput.decode(filled, "Points", days)).toEqual(
      Option.some({ ...filled, note: undefined, endOfTerm: undefined }),
    );
  });

  it.each([
    { rule: "no kind", values: { ...filled, kind: null } },
    { rule: "no value", values: { ...filled, value: null } },
    { rule: "a Klausur with a half", values: { ...filled, kind: "Written" as const } },
    { rule: "a half on marks", values: filled, scale: "Marks" as const },
    { rule: "a date after today", values: { ...filled, date: date("2026-11-17") } },
    { rule: "a note too long", values: { ...filled, note: "x".repeat(201) } },
  ])("refuses $rule", ({ values, scale }) => {
    expect(GradeInput.decode(values, scale ?? "Points", days)).toEqual(Option.none());
  });

  it("keeps an edited grade's own date, as `days` holds it", () => {
    const kept = { ...days, kept: date("2026-07-30") };

    expect(
      Option.isSome(GradeInput.decode({ ...filled, date: date("2026-07-30") }, "Points", kept)),
    ).toBe(true);
  });
});

// A draft can be older than what it is shown over: the student corrected the Jahrgang, or another device
// changed the grade's kind. What no longer fits would leave a button that does nothing.
describe("GradeInput.values", () => {
  const context = {
    scale: "Points",
    days,
    firstDay: days.range.end,
    end,
  } as const;

  it.each([
    ["keeps what fits", { kind: "Oral", value: 10.5 }, "Points", 10.5],
    ["makes a half whole for a Klausur", { kind: "Written", value: 10.5 }, "Points", 10],
    [
      "keeps a half over the Zeugnis's mark",
      { kind: "Overall", value: 9.5, endOfTerm: true },
      "Points",
      9.5,
    ],
    ["drops points off the marks", { kind: "Written", value: 12 }, "Marks", null],
    ["drops points that would read as a mark", { value: 5, scale: "Points" }, "Marks", null],
    ["keeps a mark on its scale", { value: 5, scale: "Marks" }, "Marks", 5],
  ] as const)("%s", (_, touched, scale, value) => {
    expect(GradeInput.values(undefined, touched, { ...context, scale }).value).toBe(value);
  });

  // Whether an `Overall` stands in the Zeugnis, for a term that ends on 29 January 2027.
  describe("the mark", () => {
    const whole = { range: { start: days.range.start, end } };
    const early = date("2026-12-31");
    const late = date("2027-01-01");
    const interim = { ...current, kind: "Overall", date: late } as const;

    it.each([
      ["29 days before the end", undefined, { date: early }, false],
      ["28 days before the end", undefined, { date: late }, true],
      ["the last day, which an ended term starts on", undefined, {}, true],
      ["a half", undefined, { date: late, value: 9.5 }, false],
      ["said to be the Zeugnis's, early", undefined, { date: early, endOfTerm: true }, true],
      ["said to be a Zwischenstand, late", undefined, { date: late, endOfTerm: false }, false],
      ["an entered Zwischenstand, late", interim, {}, false],
      [
        "an entered Zeugnis grade moved early",
        { ...interim, endOfTerm: true },
        { date: early },
        true,
      ],
      ["a late grade of another kind", { ...current, date: late }, {}, true],
    ] as const)("%s", (_, now, touched, endOfTerm) => {
      const shown = GradeInput.values(
        now,
        { kind: "Overall", scale: "Points", ...touched },
        { scale: "Points", days: whole, firstDay: end, end },
      );

      expect(shown.endOfTerm).toBe(endOfTerm);
    });
  });

  // November, unticked by hand, with and without a "+½" tapped by mistake.
  it.each([
    [9, true],
    [9.5, false],
  ])("a student's own mark stands at %s: %s", (value, endOfTerm) => {
    const touched = { kind: "Overall", value, scale: "Points", endOfTerm: true } as const;

    expect(GradeInput.values(undefined, touched, context)).toMatchObject({ value, endOfTerm });
  });

  it("drops a half another device's change of the kind no longer takes, and saves nothing for it", () => {
    const touched = { value: 9.5, scale: "Points" } as const;
    const values = GradeInput.values(current, touched, context);

    expect(values.value).toBe(9);
    expect(
      Option.map(GradeInput.decode(values, "Points", days), (valid) =>
        GradeInput.changes(valid, current, touched),
      ),
    ).toEqual(Option.some({}));
  });

  it("falls back from a day the term no longer has", () => {
    const touched = { date: date("2026-12-24") };

    expect(GradeInput.values(undefined, touched, context).date).toEqual(days.range.end);
    expect(GradeInput.values(current, touched, context).date).toEqual(current.date);
  });
});

describe("GradeInput.changes", () => {
  it("sends only the fields the student touched that differ, and null for a removed note", () => {
    const values = GradeInput.values(
      current,
      { value: 10, kind: "Written", note: "" },
      { scale: "Points", days, firstDay: days.range.end, end },
    );

    const valid = Option.getOrThrow(GradeInput.decode(values, "Points", days));

    expect(GradeInput.changes(valid, current, { value: 10, kind: "Written", note: "" })).toEqual({
      value: 10,
      note: null,
    });
  });

  // She picked "Klausur" for a 10, and another device made it 10,5 meanwhile. The sheet shows 10, so
  // the change has to say 10 too, or `grade.update` refuses a Klausur with a half.
  it.each([
    { touched: { kind: "Written" } as const, now: { kind: "Oral" as const } },
    { touched: { endOfTerm: true } as const, now: { kind: "Overall" as const } },
  ])("sends the whole value the sheet shows once $touched takes no half", ({ touched, now }) => {
    const later: GradeInput.Current = { ...current, ...now, value: 10.5 };

    const values = GradeInput.values(later, touched, {
      scale: "Points",
      days,
      firstDay: days.range.end,
      end,
    });

    const valid = Option.getOrThrow(GradeInput.decode(values, "Points", days));

    expect(GradeInput.changes(valid, later, touched)).toEqual({ ...touched, value: 10 });
  });
});

describe("GradeInput.sameDay", () => {
  const day = date("2026-11-16");
  const mark = { kind: "Oral", value: 7, date: day, note: undefined, endOfTerm: false } as const;

  const entries = [
    { ...mark, id: "oral", otherScale: undefined },
    { ...mark, id: "day-before", date: date("2026-11-15"), otherScale: undefined },
    { ...mark, id: "other-scale", otherScale: "Marks" as const },
    { ...mark, id: "klausur", kind: "Written" as const, otherScale: undefined },
    { ...mark, id: "zwischenstand", kind: "Overall" as const, otherScale: undefined },
    { ...mark, id: "zeugnis", kind: "Overall" as const, endOfTerm: true, otherScale: undefined },
  ];

  it.each([
    [{ kind: "Oral" as const, endOfTerm: false }, ["oral"]],
    // The mark stays in a draft whose kind changed since, and says nothing about an oral grade.
    [{ kind: "Oral" as const, endOfTerm: true }, ["oral"]],
    [{ kind: "Written" as const, endOfTerm: false }, ["klausur"]],
    [{ kind: "Overall" as const, endOfTerm: false }, ["zwischenstand"]],
    [{ kind: "Overall" as const, endOfTerm: true }, ["zeugnis"]],
    [{ kind: null, endOfTerm: false }, []],
  ])("finds for %j the grades %j", (values, ids) => {
    expect(GradeInput.sameDay({ ...values, date: day }, entries).map(({ id }) => id)).toEqual(ids);
  });

  it.each([
    [{ kind: "Written" as const }, undefined],
    [{ date: date("2026-11-15") }, undefined],
    [{ endOfTerm: true }, undefined],
    [{ value: 9 }, ["a"]],
    [{ note: "Referat" }, ["a"]],
    // Tapped again, as to close the calendar.
    [{ kind: "Oral" as const }, ["a"]],
    [{ date: day }, ["a"]],
    [{ endOfTerm: false }, ["a"]],
  ])("a choice to replace, then %j, leaves %j", (changes, replaces) => {
    const chosen = { kind: "Oral" as const, replaces: ["a"] };

    expect(GradeInput.change(chosen, changes, { ...mark, note: "" }, undefined)).toEqual({
      kind: "Oral",
      ...changes,
      replaces,
    });
  });

  it("a correction keeps the topic it began from", () => {
    const current = { ...mark, note: "alt" };

    expect(GradeInput.change({}, { note: "neu" }, current, current)).toEqual({
      note: "neu",
      base: { note: "alt" },
    });
  });

  it.each([
    [{}, ["a"], false],
    [{ replaces: ["a"] }, ["a"], true],
    // The student moved on to a day without one, or another device added a second.
    [{ replaces: ["a"] }, [], false],
    [{ replaces: ["a"] }, ["a", "b"], false],
  ])("a draft %j over the grades %j replaces them: %s", (draft, ids, replacing) => {
    expect(
      GradeInput.isReplacing(
        draft,
        ids.map((id) => ({ id })),
      ),
    ).toBe(replacing);
  });
});

it("counts a topic the question cuts as it was when the sheet opened", () => {
  const bremen = "Referat über die Entwicklung der Bevölkerung in Bremen";
  const hamburg = "Referat über die Entwicklung der Bevölkerung in Hamburg";

  const seen = (now: string | undefined, opened: string | undefined) =>
    GradeInput.seen([{ id: "a", note: now }], [{ id: "a", note: opened }])[0]?.note;

  expect(seen(bremen, bremen)).toBe(bremen);
  // Both read "Referat über die Entwicklung der Bevölk…".
  expect(seen(hamburg, bremen)).toBe(bremen);
  expect(seen("Gedicht", bremen)).toBe("Gedicht");
  expect(seen(undefined, bremen)).toBeUndefined();
  // Another device added it with the sheet open.
  expect(GradeInput.seen([{ id: "b", note: hamburg }], [])).toEqual([{ id: "b", note: undefined }]);
});

// "So lassen" beside a newer note changes only what the draft compares with, and 5 points picked
// again after the press aren't the mark 5.
it("keeps what was picked since a save, a value with its scale, but not a moved base", () => {
  const submitted = { note: "neu", value: 7, scale: "Points", base: { note: "alt" } } as const;

  expect(
    GradeInput.typedSince(submitted, { ...submitted, base: { note: "Laptop" } }, true),
  ).toEqual({});
  expect(GradeInput.typedSince(submitted, { ...submitted, value: 5 }, true)).toEqual({
    value: 5,
    scale: "Points",
  });
});

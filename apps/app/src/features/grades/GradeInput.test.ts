import { describe, expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { GradeInput } from "./GradeInput.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

// As `KeyValueStore.toSchemaStore` keeps a draft.
const Stored = Schema.fromJsonString(Schema.toCodecJson(GradeInput.Draft));
const fromStore = Schema.decodeSync(Stored);
const toStore = Schema.encodeSync(Stored);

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
    [{ value: 9 }, [{ id: "a", note: "Referat" }]],
    [{ note: "Referat" }, [{ id: "a", note: "Referat" }]],
    // Tapped again, as to close the calendar.
    [{ kind: "Oral" as const }, [{ id: "a", note: "Referat" }]],
    [{ date: day }, [{ id: "a", note: "Referat" }]],
    [{ endOfTerm: false }, [{ id: "a", note: "Referat" }]],
  ])("a choice to replace, then %j, leaves %j", (changes, replacing) => {
    const chosen = { kind: "Oral" as const, replacing: [{ id: "a", note: "Referat" }] };

    expect(GradeInput.change(chosen, changes, { ...mark, note: "" }, undefined)).toEqual({
      kind: "Oral",
      ...changes,
      replacing,
    });
  });

  it("another course drops the choice to replace, and keeps what was picked", () => {
    const chosen = { kind: "Oral", value: 9, course: "de" } as const;
    const touched = { ...chosen, replacing: [{ id: "a", note: "Referat" }] };

    expect(GradeInput.pick(touched, "de")).toBe(touched);
    expect(GradeInput.pick(touched, "ma")).toEqual({ kind: "Oral", value: 9, course: "ma" });
  });

  it.each([
    ["ma", "ma"],
    // Dropped from the course choice since, on this device or another.
    ["ku", undefined],
    [undefined, undefined],
  ])("a draft that picked %s is for %s", (course, id) => {
    const courses = [
      { id: "ma", chosen: true },
      { id: "ku", chosen: false },
    ];

    const draft = course === undefined ? {} : { course };

    expect(GradeInput.picked(draft, courses)?.id).toBe(id);
  });

  it.each([
    [{ kind: "Oral" }, Option.some("de")],
    [{ kind: "Oral", course: "ma" }, Option.some("ma")],
    // Deutsch would show a grade that was typed for Kunst.
    [{ kind: "Oral", course: "ku" }, Option.none()],
  ] as const)("what was begun as %j goes to %j as Deutsch's sheet opens", (begun, heir) => {
    const courses = [
      { id: "de", chosen: true },
      { id: "ma", chosen: true },
      { id: "ku", chosen: false },
    ];

    expect(GradeInput.heir(begun, courses, "de")).toEqual(heir);
  });

  it("a correction keeps the topic it began from", () => {
    const current = { ...mark, note: "alt" };

    expect(GradeInput.change({}, { note: "neu" }, current, current)).toEqual({
      note: "neu",
      base: { note: "alt" },
    });
  });

  it.each([
    [{}, [{ id: "a", note: "Referat" }], false],
    [{ replacing: [{ id: "a", note: "Referat" }] }, [{ id: "a", note: "Referat" }], true],
    [{ replacing: [{ id: "a", note: undefined }] }, [{ id: "a", note: undefined }], true],
    // The student moved on to a day without one, or another device added a second.
    [{ replacing: [{ id: "a" }] }, [], false],
    [{ replacing: [{ id: "a" }] }, [{ id: "a" }, { id: "b" }], false],
    // Another device changed the topic since the choice.
    [{ replacing: [{ id: "a", note: "Referat" }] }, [{ id: "a", note: "Gedicht" }], false],
    [{ replacing: [{ id: "a" }] }, [{ id: "a", note: "Gedicht" }], false],
  ])("a draft %j over the grades %j replaces them: %s", (draft, shown, replacing) => {
    const found = shown.map((each) => ({ note: undefined, ...each }));

    expect(GradeInput.isReplacing(draft, found)).toBe(replacing);
  });

  // A draft that doesn't decode is gone, and with it the grade the student was entering.
  it("a draft from before the choice held the topics keeps its values and asks again", () => {
    expect(fromStore('{"kind":"Oral","value":7,"replaces":["a"]}')).toEqual({
      kind: "Oral",
      value: 7,
    });
  });

  it("the choice to replace a grade without a topic holds after a restart", () => {
    const found = [{ id: "a", note: undefined }];

    expect(GradeInput.isReplacing(fromStore(toStore({ replacing: found })), found)).toBe(true);
  });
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

it.each([
  ["a topic", { note: "Ableitungen II" }, { note: "Ableitungen II", course: "ma" }],
  ["a topic for another course", { note: "II", course: "de" }, { note: "II", course: "de" }],
  ["another course alone", { course: "de" }, {}],
  ["the choice to replace alone", { replacing: [{ id: "a" }] }, {}],
  ["nothing", {}, {}],
])("%s picked after the press of a sheet without a course", (_, picked, left) => {
  const submitted = { course: "ma", kind: "Written", note: "Ableitungen" } as const;

  // Also where the save was refused and its card holds the grade.
  for (const saved of [true, false]) {
    const { base: _, ...typed } = GradeInput.typedSince(
      submitted,
      { ...submitted, ...picked },
      saved,
    );

    expect(typed).toEqual(left);
  }
});

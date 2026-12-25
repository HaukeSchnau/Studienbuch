import { describe, expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { GradeInput } from "./GradeInput.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

// The winter term up to Monday, 16 November 2026.
const days = { range: { start: date("2026-08-01"), end: date("2026-11-16") } };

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

describe("GradeInput.changes", () => {
  it("sends only the fields the student touched that differ, and null for a removed note", () => {
    const values = GradeInput.values(
      current,
      { value: 10, kind: "Written", note: "" },
      days.range.end,
    );

    const valid = Option.getOrThrow(GradeInput.decode(values, "Points", days));

    expect(GradeInput.changes(valid, current, { value: 10, kind: "Written", note: "" })).toEqual({
      value: 10,
      note: null,
    });
  });
});

// "So lassen" beside a newer note changes only what the draft compares with.
it("counts a draft as unchanged since its save when only its base moved", () => {
  const submitted = { note: "neu", base: { note: "alt" } };

  expect(GradeInput.unchangedSince(submitted, { note: "neu", base: { note: "Laptop" } })).toBe(
    true,
  );
  expect(GradeInput.unchangedSince(submitted, { ...submitted, note: "neuer" })).toBe(false);
});

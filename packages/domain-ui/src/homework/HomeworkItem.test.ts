import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Calendar from "temporal-polyfill/fns/Calendar";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { HomeworkItem } from "./HomeworkItem.ts";

const date = (iso: string) => PlainDateFns.fromString(iso, Calendar.getISO);

// Wednesday, 28 October 2026.
const today = date("2026-10-28");

const homework = (id: string, dueOn: string, doneOn?: string): HomeworkItem.Source => ({
  id,
  dueOn: date(dueOn),
  doneOn: doneOn === undefined ? undefined : date(doneOn),
  title: id,
  course: "MA-1",
  subject: Option.some({ name: "Mathematik", shortName: "MA" }),
  waiting: false,
});

describe("HomeworkItem", () => {
  it("shows open homework by due date, then done homework until a week after its due date or its tick", () => {
    const shown = HomeworkItem.panel(
      [
        homework("next-week", "2026-11-04"),
        homework("done-early", "2026-11-02", "2026-10-27"),
        homework("done-a-week-ago", "2026-10-21", "2026-10-21"),
        homework("done-eight-days-ago", "2026-10-20", "2026-10-20"),
        homework("forgotten", "2026-10-01"),
        homework("forgotten-done-today", "2026-10-02", "2026-10-28"),
        homework("forgotten-done-eight-days-ago", "2026-10-03", "2026-10-20"),
        homework("today", "2026-10-28"),
      ],
      today,
    );

    expect(shown.map((item) => [item.id, item.overdue, item.dimmed])).toEqual([
      ["forgotten", true, true],
      ["today", false, false],
      ["next-week", false, false],
      ["forgotten-done-today", false, true],
      ["done-a-week-ago", false, true],
      ["done-early", false, true],
    ]);
  });

  it("groups open homework by when it is due, then lists every done one by when it was ticked, the latest first", () => {
    const groups = HomeworkItem.groups(
      [
        homework("done-in-september", "2026-09-10", "2026-09-09"),
        homework("next-monday", "2026-11-02"),
        homework("done-yesterday", "2026-10-30", "2026-10-27"),
        homework("forgotten", "2026-10-01"),
        homework("sunday", "2026-11-01"),
        homework("b-same-day", "2026-10-29"),
        homework("a-same-day", "2026-10-29"),
        homework("today", "2026-10-28"),
        homework("yesterday", "2026-10-27"),
        homework("done-last-week", "2026-10-21", "2026-10-21"),
        // Ticked today though long overdue, and ticked last week though due next month.
        homework("late-done-today", "2026-10-01", "2026-10-28"),
        homework("early-done-last-week", "2026-11-20", "2026-10-21"),
      ],
      today,
    );

    expect(groups.map(({ group, homework }) => [group, homework.map((each) => each.id)])).toEqual([
      ["Überfällig", ["forgotten", "yesterday"]],
      ["Heute", ["today"]],
      ["Diese Woche", ["a-same-day", "b-same-day", "sunday"]],
      ["Später", ["next-monday"]],
      [
        "Erledigt",
        [
          "late-done-today",
          "done-yesterday",
          "early-done-last-week",
          "done-last-week",
          "done-in-september",
        ],
      ],
    ]);
  });

  it("leaves out empty groups", () => {
    const groups = HomeworkItem.groups([homework("next-week", "2026-11-04")], today);

    expect(groups.map(({ group }) => group)).toEqual(["Später"]);
  });

  it.each([
    ["open", homework("a", "2026-10-30"), "Freitag, 30.\u00A0Oktober"],
    ["today's", homework("a", "2026-10-28"), "Heute, Mittwoch"],
    ["tomorrow's", homework("a", "2026-10-29"), "Morgen, Donnerstag"],
    ["overdue", homework("a", "2026-10-26"), "Überfällig seit Montag"],
    // As the sheet still says while the student ticks it.
    ["late and done", homework("a", "2026-10-26", "2026-10-28"), "Überfällig seit Montag"],
    ["next year's", homework("a", "2027-01-11"), "Montag, 11.\u00A0Januar 2027"],
  ])("names when %s homework is due on its page", (_, source, due) => {
    expect(HomeworkItem.detail(source, today).dueDate).toBe(due);
  });

  it("names and marks a course without a subject by the course", () => {
    const item = HomeworkItem.make(
      { ...homework("a", "2026-10-30"), course: "MA-E1", subject: Option.none() },
      today,
    );

    expect([item.subject, item.mark.slot, item.mark.art]).toEqual(["MA-E1", "blue", "math"]);
  });

  it.each([
    ["00:05", 5, true],
    ["03:59", 3 * 60 + 59, true],
    ["04:00", 4 * 60, false],
    ["17:59", 17 * 60 + 59, false],
    ["18:00", 18 * 60, true],
    ["23:59", 23 * 60 + 59, true],
  ])("calls the rest of the day at %s an evening from 18:00 until 04:00", (_, minutes, evening) => {
    expect(HomeworkItem.isEvening(minutes * 60_000)).toBe(evening);
  });
});

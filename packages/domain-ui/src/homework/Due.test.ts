import { describe, expect, it } from "@effect/vitest";
import * as Calendar from "temporal-polyfill/fns/Calendar";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { Due } from "./Due.ts";

const date = (iso: string) => PlainDateFns.fromString(iso, Calendar.getISO);

// Wednesday, 28 October 2026.
const today = date("2026-10-28");

describe("Due", () => {
  it.each([
    ["2026-10-28", "Heute fällig"],
    ["2026-10-29", "Bis morgen"],
    ["2026-11-03", "Bis Dienstag"],
    ["2026-11-04", "Bis Mi,\u00A04.11."],
    ["2027-10-27", "Bis Mi,\u00A027.10.2027"],
    ["2026-10-27", "Überfällig seit gestern"],
    ["2026-10-22", "Überfällig seit Donnerstag"],
    ["2026-10-21", "Überfällig seit 21.10."],
    ["2025-12-30", "Überfällig seit 30.12.2025"],
  ])("labels open homework due on %s as %s", (dueOn, label) => {
    expect(Due.label({ id: "a", dueOn: date(dueOn) }, today)).toBe(label);
  });

  it.each([
    ["2026-10-28", "Heute erledigt"],
    ["2026-10-27", "Gestern erledigt"],
    ["2026-10-22", "Erledigt am Donnerstag"],
    ["2026-10-21", "Erledigt am 21.10."],
    ["2025-12-30", "Erledigt am 30.12.2025"],
  ])("labels homework done on %s as %s, whatever its due date", (doneOn, label) => {
    expect(Due.label({ id: "a", dueOn: date("2026-10-01"), doneOn: date(doneOn) }, today)).toBe(
      label,
    );
  });

  it.each([
    ["2026-10-28", "heute", undefined, true],
    ["2026-10-29", "morgen", "morgen", false],
    ["2026-11-03", "Dienstag", "Dienstag", false],
    ["2026-11-04", "4.\u00A0November", "4.\u00A0November", false],
    ["2027-01-11", "11.\u00A0Januar", "11.\u00A0Januar", false],
    ["2027-06-30", "30.\u00A0Juni", "30.\u00A0Juni", false],
    ["2027-10-27", "27.\u00A0Oktober 2027", "27.\u00A0Oktober 2027", false],
    ["2026-10-27", "seit gestern überfällig", "seit gestern", true],
    ["2026-10-22", "seit Donnerstag überfällig", "seit Donnerstag", true],
    ["2026-10-21", "seit 21.\u00A0Oktober überfällig", "seit 21.\u00A0Oktober", true],
  ])(
    "writes in a row that homework due on %s is due %s, and %s under its heading",
    (dueOn, alone, headed, pressing) => {
      const due = date(dueOn);

      expect([
        Due.brief({ dueOn: due }, today, false),
        Due.brief({ dueOn: due }, today, true),
        Due.isPressing(due, today),
      ]).toEqual([alone, headed, pressing]);
    },
  );

  it("adds the lesson's time to what is due today, under its heading too", () => {
    const homework = { id: "a", dueOn: today, dueAt: (11 * 60 + 40) * 60_000 };

    expect([
      Due.brief(homework, today, false),
      Due.brief(homework, today, true),
      Due.label(homework, today),
    ]).toEqual(["heute, 11:40", "11:40", "Heute fällig, 11:40"]);
  });

  it("names the year in a row where the homework's page does", () => {
    const january = date("2027-01-08");

    const [near, far] = [date("2026-12-16"), date("2026-07-20")].map((dueOn) => [
      Due.brief({ dueOn }, january, true),
      Due.day(dueOn, january),
    ]);

    expect(near).toEqual(["seit 16.\u00A0Dezember", "Mittwoch, 16.\u00A0Dezember"]);
    expect(far).toEqual(["seit 20.\u00A0Juli 2026", "Montag, 20.\u00A0Juli 2026"]);
  });

  it.each([
    ["2026-10-28", "heute"],
    ["2026-10-27", "gestern"],
    ["2026-10-22", "am Donnerstag"],
    ["2026-10-21", "am 21.\u00A0Oktober"],
  ])("writes in a row that homework was done on %s as %s", (doneOn, words) => {
    expect(Due.doneBrief(date(doneOn), today)).toBe(words);
  });
});

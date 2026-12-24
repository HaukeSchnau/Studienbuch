import { describe, expect, it } from "@effect/vitest";

import { CellWords } from "./CellWords.ts";
import { SubjectMark } from "../subject/SubjectMark.ts";
import type { WeekItem } from "./WeekItem.ts";
import { WeekLayout } from "./WeekLayout.ts";

const at = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);

  return (hours * 60 + minutes) * 60_000;
};

/** A cell of Monday, Mathematik with Brandt in A101, from "09:50-11:20". */
const cell = (times: string, more: Partial<WeekItem.Cell> = {}): WeekItem.Cell => {
  const [start = "", end = ""] = times.split("-");

  return {
    kind: "lesson",
    id: times,
    time: times,
    subject: "Mathematik",
    short: "Mathe",
    mark: SubjectMark.ofSubject({ name: "Mathematik", shortName: "MA" }),
    teacher: { now: "Brandt" },
    room: { now: "A101" },
    phase: "later",
    day: 0,
    start: at(start),
    end: at(end),
    lane: 0,
    lanes: 1,
    ...more,
  };
};

const hours = { start: at("08:00"), end: at("14:35"), labels: [] };

/** The slots placed at a point a minute, as "id top-bottom" or "+1 top-bottom". */
const placed = (cells: ReadonlyArray<WeekItem.Cell>) =>
  WeekLayout.of({ hours, cells }, 1)
    .place(395)
    .slots.map((slot) =>
      [
        slot.kind === "lesson" ? slot.cell.id : `+${String(slot.count)}`,
        `${String(Math.round(slot.top))}-${String(Math.round(slot.top + slot.height))}`,
      ].join(" "),
    );

describe("WeekLayout.of", () => {
  it.each([
    {
      name: "a lesson at its time",
      cells: [cell("09:50-11:20", { id: "ma" })],
      expected: ["ma 110-197"],
    },
    {
      name: "a cancelled lesson low above its replacement",
      cells: [
        cell("09:50-11:20", { id: "new", lanes: 2, lane: 1 }),
        cell("09:50-11:20", { id: "off", lanes: 2, off: "Entfall" }),
      ],
      expected: ["off 110-152", "new 155-197"],
    },
    {
      name: "both lessons that take the place of a cancelled double period",
      cells: [
        cell("09:50-11:20", { id: "off", lanes: 2, off: "Entfall" }),
        cell("09:50-10:35", { id: "first", lanes: 2, lane: 1 }),
        cell("10:35-11:20", { id: "second", lanes: 2, lane: 1 }),
      ],
      expected: ["first 110-137", "off 140-167", "second 170-197"],
    },
    {
      name: "two of three lessons at once, those that take place first, and how many more",
      cells: [
        cell("09:50-11:20", { id: "off", lanes: 3, off: "Entfall" }),
        cell("09:50-11:20", { id: "a", lanes: 3, lane: 1 }),
        cell("09:50-11:20", { id: "b", lanes: 3, lane: 2 }),
      ],
      expected: ["a 110-139", "b 142-170", "+1 173-197"],
    },
    {
      name: "one button for several lessons in a few minutes",
      cells: [
        cell("08:00-08:15", { id: "a", lanes: 3 }),
        cell("08:00-08:15", { id: "b", lanes: 3, lane: 1 }),
        cell("08:00-08:15", { id: "c", lanes: 3, lane: 2 }),
        cell("09:50-11:20", { id: "ma" }),
      ],
      expected: ["+3 0-16", "ma 110-197"],
    },
    {
      name: '"+1" before the lessons after it, as a screen reader goes on',
      cells: [
        cell("08:00-09:30", { id: "a", lanes: 3 }),
        cell("08:00-09:30", { id: "b", lanes: 3, lane: 1 }),
        cell("08:00-09:30", { id: "c", lanes: 3, lane: 2 }),
        cell("09:50-11:20", { id: "ma" }),
      ],
      expected: ["a 0-29", "b 32-60", "+1 63-87", "ma 110-197"],
    },
    {
      name: "lessons of two days at one time each in full",
      cells: [cell("09:50-11:20", { id: "mo" }), cell("09:50-11:20", { id: "di", day: 1 })],
      expected: ["mo 110-197", "di 110-197"],
    },
  ])("places $name", ({ cells, expected }) => {
    expect(placed(cells)).toEqual(expected);
  });

  it("hides no lesson of a full day, not even several in a few minutes", () => {
    const cells = [0, 1, 2].map((lane) =>
      cell("08:00-08:15", { id: String(lane), lanes: 3, lane }),
    );

    const layout = WeekLayout.of({ hours, cells }, 1, true);

    expect(layout.place(layout.height, () => true).slots.map((slot) => slot.kind)).toEqual([
      "lesson",
      "lesson",
      "lesson",
    ]);
  });

  it("draws every lesson of a grown day, in the same height", () => {
    const cells = [0, 1, 2].map((lane) =>
      cell("13:50-14:35", { id: String(lane), lanes: 3, lane }),
    );

    const layout = WeekLayout.of({ hours, cells }, 1);
    const { slots } = layout.place(layout.height, (day) => day === 0);

    expect(slots.map((slot) => slot.kind)).toEqual(["lesson", "lesson", "lesson"]);
    expect(Math.min(...slots.map(({ height }) => height))).toBeGreaterThanOrEqual(30);
    expect(
      slots.reduce((end, { top, height }) => Math.max(end, top + height), 0),
    ).toBeLessThanOrEqual(layout.height);
  });

  it.each([
    { name: "a single period", cells: [cell("13:50-14:35")], least: 54 },
    {
      name: "a single period with a change",
      cells: [cell("13:50-14:35", { room: { now: "NW3", was: "NW1" } })],
      least: 58,
    },
    {
      name: "two lessons in a single period",
      cells: [
        cell("13:50-14:35", { id: "off", lanes: 2, off: "Entfall" }),
        cell("13:50-14:35", { id: "new", lanes: 2, lane: 1 }),
      ],
      least: 34,
    },
    {
      name: "three lessons in a single period",
      cells: [0, 1, 2].map((lane) =>
        cell("13:50-14:35", {
          id: String(lane),
          lanes: 3,
          lane,
          off: lane === 0 ? "Entfall" : undefined,
        }),
      ),
      least: 34,
    },
  ])("asks for the height that $name needs for its words", ({ cells, least }) => {
    const layout = WeekLayout.of({ hours, cells }, 1);

    const heights = layout
      .place(layout.height)
      .slots.flatMap((slot) => (slot.kind === "lesson" ? [slot.height] : []));

    expect(Math.min(...heights)).toBeGreaterThanOrEqual(least);
  });

  it("keeps a single period's sticker and room as the text grows, with only the words taller", () => {
    const single = cell("13:50-14:35");
    const layout = WeekLayout.of({ hours, cells: [single] }, 1.3);
    const height = layout.place(layout.height).slots[0]?.height ?? 0;
    const { sticker, lines } = CellWords.of(single, { width: 64.8, height, scale: 1.3 });

    expect({ sticker, lines: lines.length }).toEqual({ sticker: 22, lines: 1 });
    // The phone's 594 points, where a week from 08:00 to 14:35 then still needs no scrolling.
    expect(layout.height).toBeLessThan(594);
  });

  it("doesn't stretch the week for a lesson of a few minutes", () => {
    const { height } = WeekLayout.of({ hours, cells: [cell("08:00-08:05")] }, 1);

    expect(height).toBeLessThan(594);
  });

  // Whatever the school's plan holds: every lesson is drawn or counted, below the one before it.
  it.each(
    [1, 15, 45, 90].flatMap((minutes) =>
      [1, 2, 3, 5].flatMap((count) => [0, 1, count].map((off) => ({ minutes, count, off }))),
    ),
  )(
    "draws or counts $count lessons in $minutes minutes, $off of them off",
    ({ minutes, count, off }) => {
      const end = at("09:50") + minutes * 60_000;

      const cells = [
        ...Array.from({ length: count }, (_, lane) => ({
          ...cell("09:50-11:20", { id: String(lane), lane, lanes: count }),
          end,
          off: lane < off ? "Entfall" : undefined,
        })),
        // The next lesson starts at once.
        { ...cell("09:50-11:20", { id: "next" }), start: end, end: end + at("01:30") },
      ];

      for (const scale of [1, 1.3]) {
        const layout = WeekLayout.of({ hours, cells }, scale);
        const { slots } = layout.place(Math.max(594, layout.height));

        const lessons = slots.reduce(
          (sum, slot) => sum + (slot.kind === "more" ? slot.count : 1),
          0,
        );

        const bottoms = slots.map(({ top, height }) => top + height);

        expect(lessons).toBe(count + 1);
        expect(Math.min(...slots.map(({ height }) => height))).toBeGreaterThanOrEqual(16 * scale);
        expect(slots.slice(1).every(({ top }, index) => top > (bottoms[index] ?? 0))).toBe(true);
      }
    },
  );
});

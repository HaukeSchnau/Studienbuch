import { describe, expect, it } from "@effect/vitest";
import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";

import { DayFit } from "./DayFit.ts";

const size = Tokens.type.callout.size;
const number = TextWidth.width("30", "700") * size;

describe("DayFit", () => {
  it.each([
    { name: "stays as it is at the usual size", column: 50, fontScale: 1, circle: 40 },
    { name: "stays as it is at Android's largest", column: 40, fontScale: 2, circle: 40 },
    { name: "grows with the number", column: 52, fontScale: 2.143, circle: 42.8 },
    { name: "ends where the column does", column: 52, fontScale: 3.571, circle: 52 },
    { name: "is smaller in a browser at 200 %", column: 22, fontScale: 1, circle: 22 },
  ])("a day's circle $name", ({ column, fontScale, circle }) => {
    expect(DayFit.circle(column, fontScale)).toBeCloseTo(circle, 1);
  });

  it.each([
    { column: 22, air: 2, percent: 103 },
    { column: 40, air: 2, percent: 196 },
    { column: 47, air: 6, percent: 211 },
    { column: 52, air: 6, percent: 237 },
  ])(
    "numbers grow to $percent % in a column of $column points and leave $air of them",
    ({ column, air, percent }) => {
      const most = DayFit.numbers(size, column);

      expect(column - number * most).toBeGreaterThanOrEqual(air - 0.01);
      expect(most * 100).toBeCloseTo(percent, 0);
    },
  );
});

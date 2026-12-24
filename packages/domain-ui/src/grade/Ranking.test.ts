import { expect, it } from "@effect/vitest";
import { Standing } from "@stu/core";
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";

import { Ranking } from "./Ranking.ts";

const course = (subject: string, value: string | undefined) => ({
  subject,
  standing:
    value === undefined
      ? Standing.Result.None()
      : Standing.Result.Estimated({
          estimate: {
            value: BigDecimal.fromStringUnsafe(value),
            from: "Both",
            share: { ratio: { written: 1, other: 1 }, from: "State" },
          },
        }),
});

it.each([
  ["Points", ["Sport", "Englisch", "Musik", "Physik", "Deutsch", "Kunst"]],
  ["Marks", ["Physik", "Englisch", "Musik", "Sport", "Deutsch", "Kunst"]],
] as const)("%s list the best Stand first, equal ones by name, none last", (scale, order) => {
  const courses = [
    course("Kunst", undefined),
    course("Physik", "1"),
    course("Musik", "2.5"),
    course("Deutsch", undefined),
    course("Sport", "5"),
    course("Englisch", "2.5"),
  ];

  expect(
    Arr.sort(courses, Ranking.bestFirst(Option.some(scale))).map(({ subject }) => subject),
  ).toEqual(order);
});

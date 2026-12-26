import { expect, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as Schema from "effect/Schema";

import { ExamLine } from "./ExamLine.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

it("counts an exam as ahead until its day is over", () => {
  const yesterday = { date: date("2026-11-16") };
  const today = { date: date("2026-11-17") };
  const tomorrow = { date: date("2026-11-18") };

  expect(ExamLine.split([yesterday, today, tomorrow], today.date)).toEqual({
    ahead: [today, tomorrow],
    past: [yesterday],
  });
});

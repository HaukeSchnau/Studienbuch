import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { CourseKey } from "./CourseKey.ts";

/** LB's outing on 2 September, to `taughtTo`. */
const outing = (taughtTo = ["12"]) => ({ date: "2026-09-02", teachers: ["LB"], taughtTo });

const lesson = (key: string, date: string, teachers = ["LB"], taughtTo = ["12"]) => ({
  key,
  date,
  teachers,
  taughtTo,
});

describe("CourseKey", () => {
  // Corpus v1's outings of 2026/27: sf2's, EN1's and the others' teachers teach one course in the
  // grade, EK1's teacher two of which one meets that day, T803 two that both meet that day.
  it.each([
    {
      name: "files an outing under the one course its teacher teaches its classes",
      taught: [lesson("sf2/12", "2026-09-09"), lesson("MA/11.1", "2026-09-02", ["LB"], ["11.1"])],
      course: Option.some("sf2/12"),
    },
    {
      name: "files it under a Kopplung that holds all of its classes",
      to: ["11.1", "12"],
      taught: [lesson("INF/11.1+12", "2026-09-09", ["LB"], ["11.1", "12"])],
      course: Option.some("INF/11.1+12"),
    },
    {
      name: "files it under the one of two courses that meets on its day",
      taught: [lesson("EK1/12", "2026-09-02"), lesson("ds1/12", "2026-09-03")],
      course: Option.some("EK1/12"),
    },
    {
      name: "keeps it apart when two courses meet on its day",
      taught: [lesson("sf1/12", "2026-09-02"), lesson("GE1/12", "2026-09-02")],
      course: Option.none(),
    },
    {
      name: "keeps it apart when neither of two courses meets on its day",
      taught: [lesson("sf1/12", "2026-09-09"), lesson("GE1/12", "2026-09-08")],
      course: Option.none(),
    },
    {
      name: "keeps it apart from another teacher's course",
      taught: [lesson("sf2/12", "2026-09-02", ["LC"])],
      course: Option.none(),
    },
    {
      name: "keeps it apart from a course of only some of its classes",
      taught: [lesson("MA/11.1", "2026-09-02", ["LB"], ["11.1"])],
      course: Option.none(),
    },
  ])("$name", ({ to, taught, course }) => {
    assert.deepStrictEqual(CourseKey.outingCourse(outing(to), taught), course);
  });
});

describe("CourseKey.resolver", () => {
  // A daytime run reads no meetings, so it knows a course of one day only by its key.
  const resolve = CourseKey.resolver(
    { parallels: new Set(), once: new Set() },
    (key) => key === "PW1/12/LB@2026-02-10",
  );

  it.each([
    {
      name: "keeps a known course of one day on that day",
      date: "2026-02-10",
      key: "PW1/12/LB@2026-02-10",
    },
    {
      name: "files the group's rows of other days under the family",
      date: "2026-02-12",
      key: "PW1/12",
    },
    {
      name: "files a row without a date, such as an exam's, under the family",
      date: undefined,
      key: "PW1/12",
    },
  ])("$name", ({ date, key }) => {
    assert.strictEqual(resolve("PW1/12", ["LB"], date), key);
  });
});

describe("CourseKey.grouping", () => {
  const meeting = (date: string, teacher: string, status: "Regular" | "Cancelled") => ({
    family: "PW1/12",
    date,
    start: 35_100_000,
    teachers: [teacher],
    status,
  });

  it.each([
    {
      // corpus v1: LA's PW1 cancelled all week, and LB's PW1 for other students in one slot.
      name: "makes a group planned once, beside a cancelled lesson of a recurring group, a course of its day",
      meetings: [
        meeting("2026-02-04", "LA", "Cancelled"),
        meeting("2026-02-10", "LA", "Cancelled"),
        meeting("2026-02-10", "LB", "Regular"),
      ],
      once: ["PW1/12/LB@2026-02-10"],
    },
    {
      // At the window's end a weekly group can show once, as can a lesson planned beside it once.
      name: "keeps both apart from courses of a day when neither recurs",
      meetings: [meeting("2026-02-10", "LA", "Cancelled"), meeting("2026-02-10", "LB", "Regular")],
      once: [],
    },
    {
      name: "keeps a group with a cancelled row of its own in the slot in its course",
      meetings: [
        meeting("2026-02-04", "LA", "Cancelled"),
        meeting("2026-02-10", "LA", "Cancelled"),
        meeting("2026-02-10", "LB", "Cancelled"),
        meeting("2026-02-10", "LB", "Regular"),
      ],
      once: [],
    },
    {
      name: "keeps a recurring group in its course",
      meetings: [
        meeting("2026-02-04", "LA", "Cancelled"),
        meeting("2026-02-10", "LA", "Cancelled"),
        meeting("2026-02-03", "LB", "Regular"),
        meeting("2026-02-10", "LB", "Regular"),
      ],
      once: [],
    },
  ])("$name", ({ meetings, once }) => {
    assert.deepStrictEqual([...CourseKey.grouping(meetings).once], once);
  });
});

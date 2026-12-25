import { describe, expect, it } from "@effect/vitest";
import { CivilTime, Course } from "@stu/core";
import * as Schema from "effect/Schema";

import { SubjectMark } from "../subject/SubjectMark.ts";
import type { Board } from "./AbsenceBoard.tsx";
import type { Slip } from "./AbsenceSlip.tsx";
import type { MissedExam } from "./MissedExamSheet.tsx";
import { examKey, first, onDesk, without } from "./useStamped.ts";

const day = Schema.decodeSync(CivilTime.PlainDate)("2026-12-10");

const slip = (id: string, excused = false): Slip => ({
  id,
  days: { start: day, end: day },
  reason: "krank",
  lessons: 2,
  courses: ["Mathematik"],
  brief: ["Mathe"],
  signers: [],
  excused,
  waiting: false,
});

const exam = (settled = false): MissedExam => ({
  absence: "a",
  courseId: Course.Id.make("ma-1"),
  date: day,
  name: "Klausur",
  subject: "Mathematik",
  brief: "Mathe",
  mark: SubjectMark.ofCourse("Mathematik"),
  teacher: undefined,
  settled,
});

/** The papers that lie there, a stamped one with its stamp, then what is done. */
const look = ({ exams, unsigned, done }: Board) => ({
  papers: [
    ...exams.map((each) => `Klausur${each.settled ? " geklärt" : ""}`),
    ...unsigned.map((each) => `${each.id}${each.excused ? " entschuldigt" : ""}`),
  ],
  done: done.map((each) => (each.kind === "exam" ? "Klausur" : each.slip.id)),
});

describe("onDesk", () => {
  const desk: Board = {
    exams: [exam()],
    unsigned: [slip("a"), slip("b"), slip("c")],
    done: [{ kind: "absence", slip: slip("old", true) }],
  };

  it.each([
    {
      rule: "a slip whose last signature came in its place",
      board: {
        exams: [exam()],
        unsigned: [slip("a"), slip("c")],
        done: [...desk.done, { kind: "absence", slip: slip("b", true) }],
      },
      is: { papers: ["Klausur", "a", "b entschuldigt", "c"], done: ["old"] },
    },
    {
      rule: "a settled Klausur in its place",
      board: {
        ...desk,
        exams: [],
        done: [...desk.done, { kind: "exam", exam: exam(true) }],
      },
      is: { papers: ["Klausur geklärt", "a", "b", "c"], done: ["old"] },
    },
    {
      rule: "nothing of a slip that another device deleted, and a new one after the rest",
      board: { ...desk, unsigned: [slip("a"), slip("c"), slip("new")] },
      is: { papers: ["Klausur", "a", "c", "new"], done: ["old"] },
    },
    {
      rule: "at once what goes back to what is open",
      board: { ...desk, unsigned: [slip("old"), ...desk.unsigned], done: [] },
      is: { papers: ["Klausur", "old", "a", "b", "c"], done: [] },
    },
  ] satisfies ReadonlyArray<{
    readonly rule: string;
    readonly board: Board;
    readonly is: ReturnType<typeof look>;
  }>)("keeps $rule", ({ board, is }) => {
    expect(look(onDesk(board, desk, true))).toEqual(is);
  });

  it("shows a finished paper as it lay until its stamp may land, and everything else at once", () => {
    const board: Board = {
      exams: [],
      unsigned: [slip("a"), slip("new")],
      done: [
        { kind: "absence", slip: slip("b", true) },
        { kind: "exam", exam: exam(true) },
      ],
    };

    expect(look(onDesk(board, desk, false))).toEqual({
      papers: ["Klausur", "a", "b", "new"],
      done: [],
    });
  });

  it("lets each paper go by itself", () => {
    const board: Board = {
      ...desk,
      exams: [],
      unsigned: [slip("a"), slip("c")],
      done: [
        { kind: "absence", slip: slip("b", true) },
        { kind: "exam", exam: exam(true) },
      ],
    };

    expect(look(onDesk(board, without(desk, "b"), true))).toEqual({
      papers: ["Klausur geklärt", "a", "c"],
      done: ["b"],
    });
    expect(look(onDesk(board, without(desk, examKey(exam())), true))).toEqual({
      papers: ["a", "b entschuldigt", "c"],
      done: ["Klausur"],
    });
  });

  it("never brings up a slip that was signed elsewhere while the Klausur lay over it", () => {
    const lying = first(desk);

    const board: Board = {
      exams: [],
      unsigned: [slip("b"), slip("c")],
      done: [
        { kind: "absence", slip: slip("a", true) },
        { kind: "exam", exam: exam(true) },
      ],
    };

    expect(look(first(onDesk(board, lying, true))).papers).toEqual(["Klausur geklärt"]);
    expect(look(first(onDesk(board, without(lying, examKey(exam())), true))).papers).toEqual(["b"]);
  });
});

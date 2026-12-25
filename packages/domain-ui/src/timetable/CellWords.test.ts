import { describe, expect, it } from "@effect/vitest";

import { SubjectMark } from "../subject/SubjectMark.ts";
import { CellWords } from "./CellWords.ts";
import type { WeekItem } from "./WeekItem.ts";

/** Mathematik with Brandt in A101. */
const mathe: WeekItem.Cell = {
  kind: "lesson",
  id: "ma",
  time: "08:00–09:30",
  subject: "Mathematik",
  short: "Mathe",
  mark: SubjectMark.ofSubject({ name: "Mathematik", shortName: "MA" }),
  teacher: { now: "Brandt" },
  room: { now: "A101" },
  phase: "later",
  day: 0,
  start: 28_800_000,
  end: 34_200_000,
  lane: 0,
  lanes: 1,
};

// A phone 390 points wide gives a day 64.8, and its screen about 1.45 a minute.
const said = (more: Partial<WeekItem.Cell>, height: number, width = 64.8) => {
  const { sticker, name, lines, pencil, book } = CellWords.of(
    { ...mathe, ...more },
    {
      width,
      height,
      scale: 1,
    },
  );

  return [
    `${sticker === undefined ? "no" : String(sticker)} sticker`,
    name.text,
    ...lines.map(({ kind, text }) => `${kind} ${text}`),
    ...(pencil ? ["pencil"] : []),
    ...(book ? ["book"] : []),
  ].join(", ");
};

describe("CellWords.of", () => {
  const double = 128;
  const single = 64;

  it.each([
    {
      name: "a lesson as planned",
      more: {},
      in90: "40 sticker, Mathe, room A101",
      in45: "28 sticker, Mathe, room A101",
    },
    {
      name: "a changed room",
      more: { room: { now: "NW3", was: "NW1" }, note: "Raumänderung" },
      in90: "40 sticker, Mathe, note NW3",
      in45: "28 sticker, Mathe, note NW3",
    },
    {
      name: "a substitute",
      more: { teacher: { now: "Voss", was: "Brandt" }, note: "Vertretung" },
      in90: "40 sticker, Mathe, room A101, note Voss",
      in45: "28 sticker, Mathe, note Voss",
    },
    {
      name: "a change without a new value, whose one line is the room on the note",
      more: { note: "Zusätzlich", shortChange: "Zusatz" },
      in90: "40 sticker, Mathe, room A101, note Zusatz",
      in45: "28 sticker, Mathe, note A101",
    },
    {
      name: "a lesson whose teacher is gone without a substitute",
      more: {
        teacher: { now: "", was: "Brandt" },
        note: "Betreuung",
        shortChange: "Aufsicht",
        room: undefined,
      },
      in90: "40 sticker, Mathe, note Aufsicht",
      in45: "28 sticker, Mathe, note Aufsicht",
    },
    {
      name: "that lesson in its usual room",
      more: { teacher: { now: "", was: "Brandt" }, note: "Betreuung", shortChange: "Aufsicht" },
      in90: "40 sticker, Mathe, room A101, note Aufsicht",
      in45: "28 sticker, Mathe, note Aufsicht",
    },
    {
      name: "a cancelled lesson",
      more: { off: "Entfall" },
      in90: "40 sticker, Mathe, off Entfall",
      in45: "28 sticker, Mathe, off Entfall",
    },
    {
      name: "a lesson off for another reason",
      more: { off: "Freisetzung", shortChange: "Frei" },
      in90: "40 sticker, Mathe, off Frei",
      in45: "28 sticker, Mathe, off Frei",
    },
    {
      name: "an exam, without the school's number for it",
      more: { exam: "Klausur Sek2" },
      in90: "40 sticker, Mathe, room A101, exam Klausur",
      in45: "28 sticker, Mathe, room A101, pencil",
    },
    {
      name: "an exam whose word is too long for the column",
      more: { exam: "Lernkontrolle" },
      in90: "40 sticker, Mathe, room A101, pencil",
      in45: "28 sticker, Mathe, room A101, pencil",
    },
    {
      name: "an exam with a substitute and homework",
      more: {
        exam: "Klausur",
        homework: true,
        teacher: { now: "Voss", was: "Brandt" },
        note: "Vertretung",
      },
      in90: "40 sticker, Mathe, room A101, note Voss, exam Klausur, book",
      in45: "28 sticker, Mathe, note Voss, pencil, book",
    },
    {
      name: "a long room",
      more: { room: { now: "Lehrerzimmer" } },
      in90: "40 sticker, Mathe, room Lehrerz.",
      in45: "28 sticker, Mathe, room Lehrerz.",
    },
    {
      name: "a substitute with a double name",
      more: { teacher: { now: "Feldmann-Krause", was: "Brandt" }, note: "Vertretung" },
      in90: "40 sticker, Mathe, room A101, note Feldmann",
      in45: "28 sticker, Mathe, note Feldmann",
    },
    {
      name: "a room with a hyphen, which is no double name",
      more: { room: { now: "-101 Keller" } },
      in90: "40 sticker, Mathe, room -101 Kell.",
      in45: "28 sticker, Mathe, room -101 Kell.",
    },
    {
      name: "two rooms with long names",
      more: { room: { now: "Mehrzweckraum Nord, Aula" } },
      in90: "40 sticker, Mathe, room Mehrzw.+",
      in45: "28 sticker, Mathe, room Mehrzw.+",
    },
    {
      name: "two rooms",
      more: { room: { now: "Sporthalle, Aula" } },
      in90: "40 sticker, Mathe, room Sporth. +1",
      in45: "28 sticker, Mathe, room Sporth. +1",
    },
  ])("says $name", ({ more, in90, in45 }) => {
    expect({ in90: said(more, double), in45: said(more, single) }).toEqual({ in90, in45 });
  });

  it("puts the change before the exam and the exam before the room as the cell gets lower", () => {
    const all = { exam: "Klausur", teacher: { now: "Voss", was: "Brandt" }, note: "Vertretung" };

    expect([118, 96, 90, 82, 76, 64, 34, 20].map((height) => said(all, height))).toEqual([
      "40 sticker, Mathe, room A101, note Voss, exam Klausur",
      "28 sticker, Mathe, room A101, note Voss, exam Klausur",
      "22 sticker, Mathe, room A101, note Voss, exam Klausur",
      "28 sticker, Mathe, note Voss, exam Klausur",
      "22 sticker, Mathe, note Voss, exam Klausur",
      "28 sticker, Mathe, note Voss, pencil",
      "no sticker, Mathe, note Voss, pencil",
      "no sticker, Mathe, pencil",
    ]);
  });

  it("writes a shorter name beside the badges of a cell without a sticker", () => {
    const more = { short: "Englisch", mark: { ...mathe.mark, letters: "EN" } };

    expect(said(more, 34)).toBe("no sticker, Englisch, room A101");
    expect(said({ ...more, homework: true }, 34)).toBe("no sticker, EN, room A101, book");
    // Five days at 330 points, and six at 390.
    expect(said({ ...more, homework: true }, 34, 52)).toBe("no sticker, EN, room A101, book");
    expect(said({ ...more, homework: true, exam: "Klausur" }, 34)).toBe(
      "no sticker, EN, room A101, pencil, book",
    );
  });

  it("leaves the homework's badge out where the name has no room between two of them", () => {
    const more = { homework: true, exam: "Klausur" };

    // Six days at 330 points, five at 330, and six at 390.
    expect([43, 52, 53].map((width) => said(more, 34, width))).toEqual([
      "no sticker, MA, room A101, pencil",
      "no sticker, MA, room A101, pencil",
      "no sticker, MA, room A101, pencil",
    ]);
  });

  it("says the full name and the teacher in a tablet's column", () => {
    expect(said({}, 128, 104)).toBe("40 sticker, Mathematik, room A101, teacher Brandt");
    expect(said({ off: "Entfall" }, 128, 104)).toBe("40 sticker, Mathematik, off Entfall");
  });

  it("never shortens a room's number", () => {
    const rooms = { room: { now: "A101, A102" } };

    expect([64.8, 48, 44].map((width) => said(rooms, 128, width))).toEqual([
      "40 sticker, Mathe, room A101 +1",
      "40 sticker, Mathe, room A101+",
      "40 sticker, Mathe, room A101+",
    ]);
  });
});

// A grown weekday is 175 points wide on a phone of 390, and 142 on one of 330.
const inFull = (more: Partial<WeekItem.Cell>, height: number, width = 175) => {
  const { sticker, name, rows } = CellWords.inFull(
    { ...mathe, ...more },
    { width, height, scale: 1 },
  );

  return [
    String(sticker),
    name.text,
    ...rows.map((row) => row.map(({ kind, text }) => `${kind} ${text}`).join(" + ")),
  ].join(", ");
};

describe("CellWords.inFull", () => {
  const substitute = { teacher: { now: "Voss", was: "Brandt" }, note: "Vertretung" };

  it.each([
    { name: "a lesson as planned", more: {}, says: "53, Mathematik, room A101, teacher Brandt" },
    {
      name: "a change in full",
      more: { note: "Zusätzlich", shortChange: "Zusatz" },
      says: "53, Mathematik, room A101, teacher Brandt, note Zusätzlich",
    },
    {
      name: "a cancelled lesson in full",
      more: { off: "Freisetzung", shortChange: "Frei" },
      says: "53, Mathematik, off Freisetzung",
    },
    {
      name: "an exam with a substitute",
      more: { ...substitute, exam: "Klausur Sek2" },
      says: "53, Mathematik, room A101, note Voss, exam Klausur Sek2",
    },
    {
      name: "a teacher who is gone without a substitute",
      more: { teacher: { now: "", was: "Brandt" }, note: "Betreuung" },
      says: "53, Mathematik, room A101, note Betreuung",
    },
    {
      name: "the same in a new room",
      more: {
        teacher: { now: "", was: "Brandt" },
        room: { now: "B201", was: "A101" },
        note: "Betreuung",
      },
      says: "53, Mathematik, note B201, note Betreuung",
    },
  ])("says $name", ({ more, says }) => {
    expect(inFull(more, 128)).toBe(says);
  });

  it("leaves an exam that doesn't fit whole to the pencil", () => {
    const exam = { exam: "Lernkontrolle", teacher: undefined };

    expect(inFull(exam, 128, 175)).toBe("53, Mathematik, room A101, exam Lernkontrolle");
    expect(inFull(exam, 128, 125)).toBe("38, Mathe, room A101");
  });

  it("takes a change's shorter word before it abbreviates", () => {
    const untaught = { teacher: { now: "", was: "Brandt" }, note: "Betreuung" };

    expect(inFull({ ...untaught, shortChange: "Aufsicht" }, 128, 116)).toBe(
      "35, Mathe, room A101, note Aufsicht",
    );
  });

  it("drops the teacher first and what changed last as the cell gets lower", () => {
    const all = { ...substitute, exam: "Klausur" };

    expect([128, 64, 48, 34, 20].map((height) => inFull(all, height))).toEqual([
      "53, Mathematik, room A101, note Voss, exam Klausur",
      "36, Mathematik, room A101 + note Voss, exam Klausur",
      "36, Mathematik, note Voss + exam Klausur",
      "24, Mathematik, note Voss + exam Klausur",
      "14, Mathematik",
    ]);
  });
});

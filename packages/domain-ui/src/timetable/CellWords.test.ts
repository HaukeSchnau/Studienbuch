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
  const { sticker, name, lines, pencil } = CellWords.of(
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
      in90: "40 sticker, Mathe, room A101, note Voss, exam Klausur",
      in45: "28 sticker, Mathe, note Voss, pencil",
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
    expect(said({ ...more, homework: true }, 34)).toBe("no sticker, EN, room A101");
    // Five days at 330 points, and six at 390.
    expect(said({ ...more, homework: true }, 34, 52)).toBe("no sticker, EN, room A101");
    expect(said({ ...more, homework: true, exam: "Klausur" }, 34)).toBe(
      "no sticker, EN, room A101, pencil",
    );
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

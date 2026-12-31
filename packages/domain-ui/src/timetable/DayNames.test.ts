import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { SubjectMark } from "../subject/SubjectMark.ts";
import type { DayLine } from "./DayLine.ts";
import { DayNames } from "./DayNames.ts";

const shortNames = new Map(
  Object.entries({
    Mathematik: "MA",
    Englisch: "EN",
    Deutsch: "DE",
    Geschichte: "GE",
    Sport: "SP",
    "Politik-Wirtschaft": "PW",
  }),
);

const stop = (name: string): DayLine.Stop => {
  if (name === "Frei") return { kind: "free", id: name, start: 0, end: 1, over: false };

  const subject = { name, shortName: shortNames.get(name) ?? "" };

  return {
    kind: "lesson",
    id: name,
    time: "",
    start: 0,
    end: 1,
    phase: "later",
    short: SubjectMark.short(subject),
    ...SubjectMark.named(name, Option.some(subject)),
  };
};

const names = (subjects: ReadonlyArray<string>, room: number, wide = false) => {
  const all = DayNames.of(subjects.map(stop), { size: wide ? 17 : 13, room, scale: 1, wide });

  return [all.map(({ text }) => text).join(" "), ...new Set(all.map(({ size }) => size))];
};

describe("DayNames.of", () => {
  const day = ["Mathematik", "Englisch", "Frei", "Deutsch"];

  it("writes a day's names at the size of the longest", () => {
    expect(names(day, 80)).toEqual(["Mathe Englisch Frei Deutsch", 13]);
    expect(names(day, 48)).toEqual(["Mathe Englisch Frei Deutsch", 11.9]);
  });

  it("takes the school's short form for all of them as soon as one doesn't fit", () => {
    // Eight lessons on a phone 390 points wide.
    expect(names(day, 41.75)).toEqual(["MA EN Frei DE", 13]);
    expect(names(["Sport", "Mathematik"], 41.75)).toEqual(["Sport Mathe", 13]);
  });

  it("writes the short forms at one size too, and cuts none on the fullest day", () => {
    const stops = ["TUT", "WUN", "MUS", "EN"].map((shortName) => ({
      ...stop("Englisch"),
      mark: SubjectMark.ofSubject({ name: `Fach ${shortName}`, shortName }),
    }));

    const at = (room: number) => DayNames.of(stops, { size: 13, room, scale: 1.3, wide: false });

    // Nine lessons on a phone 360 points wide, and twelve.
    for (const room of [34, 24]) {
      expect(at(room).map(({ text }) => text)).toEqual(["TUT", "WUN", "MUS", "EN"]);
      expect(new Set(at(room).map(({ size }) => size)).size).toBe(1);
    }
  });

  it("writes them whole on a wide page while all of them stay large", () => {
    expect(names(day, 110, true)).toEqual(["Mathematik Englisch Frei Deutsch", 17]);
    expect(names([...day, "Politik-Wirtschaft"], 110, true)).toEqual([
      "Mathematik Englisch Frei Deutsch PoWi",
      17,
    ]);
    expect(names([...day, "Politik-Wirtschaft"], 60, true)).toEqual([
      "Mathe Englisch Frei Deutsch PoWi",
      14.9,
    ]);
  });
});

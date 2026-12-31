import { describe, expect, it } from "@effect/vitest";

import { HeadingFit } from "./HeadingFit.ts";
import { TextWidth } from "./TextWidth.ts";

const screen = { size: 32, line: 40 };
const shown = (text: string) => text.replaceAll("\u00AD", "|");

describe("HeadingFit", () => {
  it.each([
    { name: "leaves the usual size", text: "Fehlzeiten", room: 320, fontScale: 1, points: 32 },
    {
      name: "keeps the largest text where it fits",
      text: "Noten",
      room: 320,
      fontScale: 2,
      points: 64,
    },
    {
      name: "shrinks as far as the word needs",
      text: "Fehlzeiten",
      room: 320,
      fontScale: 2,
      points: 63,
    },
    {
      name: "counts the longest word only",
      text: "Meine Fehlzeiten",
      room: 320,
      fontScale: 2,
      points: 63,
    },
    {
      name: "breaks behind a hyphen",
      text: "Politik-Wirtschaft",
      room: 320,
      fontScale: 2,
      points: 60,
    },
    {
      name: "keeps its size where no screen is known",
      text: "Naturwissenschaften",
      room: Number.POSITIVE_INFINITY,
      fontScale: 1,
      points: 32,
    },
    {
      name: "shrinks at the usual text size",
      text: "Naturwissenschaften",
      room: 280,
      fontScale: 1,
      points: 27,
    },
  ])("$name", ({ text, room, fontScale, points }) => {
    const fitted = HeadingFit.fit(text, "900", { ...screen, room, fontScale });

    expect(fitted.text).toBe(text);
    expect(fitted.size?.points ?? screen.size * fontScale).toBe(points);
  });

  it("lets joined words part before it shrinks for them", () => {
    const week = "21. bis 25.\u00A0Dezember";

    const at = (fontScale: number) =>
      HeadingFit.fit(week, "900", { size: 26, line: 32, room: 250, fontScale });

    expect(at(1.4)).toEqual({ text: week, hyphenated: false, size: undefined });
    expect(at(1.9)).toEqual({ text: "21. bis 25. Dezember", hyphenated: false, size: undefined });

    // As small as "Dezember" alone needs.
    expect(at(3)).toEqual(
      HeadingFit.fit("21. bis 25. Dezember", "900", {
        size: 26,
        line: 32,
        room: 250,
        fontScale: 3,
      }),
    );
  });

  it("breaks a long word of joined ones at a syllable, once they have parted", () => {
    const at = (room: number) =>
      HeadingFit.fit("Mittwoch, 30.\u00A0September", "900", { ...screen, room, fontScale: 2 });

    // Both words fit a line of their own, so none breaks.
    expect(at(220)).toMatchObject({ text: "Mittwoch, 30. September", hyphenated: false });
    expect(shown(at(150).text)).toBe("Mitt|woch, 30. Sep|tem|ber");
  });

  it("breaks a word where it says, and only once it must", () => {
    const title = "Haus\u00ADaufgaben";
    const frame = { size: 26, line: 32, fontScale: 2 };

    expect(HeadingFit.fit(title, "900", { ...frame, room: 272 }).text).toBe("Hausaufgaben");
    expect(HeadingFit.fit(title, "900", { ...frame, room: 232 }).text).toBe(title);
  });

  it.each([
    { name: "Александрина", broken: "А|лек|санд|ри|на" },
    { name: "Désirée-Maximiliane", broken: "Désirée-Ma|xi|mi|lia|ne" },
  ])("breaks the name $name at its syllables", ({ name, broken }) => {
    const { text } = HeadingFit.fit(name, "900", { ...screen, room: 200, fontScale: 2 });

    expect(shown(text)).toBe(broken);
  });

  it.each([
    {
      name: "a little",
      text: "Versuchsprotokoll",
      room: 280,
      points: 31,
      shown: "Versuchsprotokoll",
    },
    {
      name: "no further than 85 %, and then breaks",
      text: "Naturwissenschaften",
      room: 200,
      points: 28.9,
      shown: "Na|tur|wis|sen|schaf|ten",
    },
    { name: "as a room does", text: "A101", room: 80, points: 31, shown: "A101" },
    {
      name: "and an address takes no hyphen",
      text: "magdalena@beispielschule.example",
      room: 200,
      points: 28.9,
      shown: "magdalena@beispielschule.example",
    },
  ])("shrinks a label $name", ({ text, room, points, shown: expected }) => {
    const fitted = HeadingFit.fit(text, "800", { size: 17, line: 22, room, fontScale: 2 });

    expect(shown(fitted.text)).toBe(expected);
    expect(fitted.size?.points).toBeCloseTo(points);
  });

  it("stays larger than body text and hyphenates only the word that is too long", () => {
    const { text, size } = HeadingFit.fit("Meine Naturwissenschaften", "900", {
      ...screen,
      room: 320,
      fontScale: 2,
    });

    expect(shown(text)).toBe("Meine Na|tur|wis|sen|schaf|ten");
    expect(size?.points).toBeGreaterThan(17 * 2);

    for (const part of text.split(/[ \u00AD]/u))
      expect(TextWidth.width(`${part}-`, "900") * (size?.points ?? 0)).toBeLessThanOrEqual(320);
  });
});

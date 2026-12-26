import { describe, expect, it } from "@effect/vitest";

import { TextWidth } from "./TextWidth.ts";

describe("TextWidth", () => {
  it.each([
    { name: "leaves a word that fits", texts: ["Mathe"], room: 60, fitted: "Mathe 14.5" },
    { name: "shrinks a longer one", texts: ["Englisch"], room: 50, fitted: "Englisch 12.1" },
    {
      name: "takes the shorter name before going under 11 points",
      texts: ["Erdkunde", "EK"],
      room: 45,
      fitted: "EK 14.5",
    },
    {
      name: "abbreviates before a vowel",
      texts: ["Raumänderung"],
      room: 50,
      fitted: "Raumän. 11",
    },
    { name: "keeps ch together", texts: ["Zusätzlich"], room: 50, fitted: "Zusätzl. 11" },
    {
      name: "abbreviates the first name of two",
      texts: ["Ostermann-Feldkamp"],
      room: 58,
      fitted: "Osterman. 11",
    },
  ] as const)("$name", ({ texts, room, fitted }) => {
    const { text, size } = TextWidth.fit({ texts }, "900", { size: 14.5, room });

    expect(`${text} ${String(size)}`).toBe(fitted);
  });

  it("measures what keeps a line together as if it weren't there", () => {
    expect(TextWidth.width("Raum\u00A0A101", "700")).toBe(TextWidth.width("Raum A101", "700"));
    expect(TextWidth.width("A-\u2060Woche", "700")).toBe(TextWidth.width("A-Woche", "700"));
  });

  it("keeps the tail behind an abbreviated word", () => {
    const words = { texts: ["Schwimmhalle, Aula"], word: "Schwimmhalle", tail: " +1" } as const;

    expect(TextWidth.fit(words, "700", { size: 13, room: 58 })).toEqual({
      text: "Schw. +1",
      size: 11,
    });
  });

  it.each([
    { title: "Ferien", room: 189, lines: ["Ferien"], size: 22 },
    { title: "Weihnachts\u00ADferien", room: 180, lines: ["Weihnachts-", "ferien"], size: 22 },
    { title: "Weihnachts\u00ADferien", room: 300, lines: ["Weihnachtsferien"], size: 22 },
    {
      title: "Tag der Deutschen Einheit",
      room: 120,
      lines: ["Tag der", "Deutschen", "Einheit"],
      size: 22,
    },
    {
      title: "Beweglicher Ferientag vor dem Tag der Arbeit",
      room: 80,
      lines: ["Beweglicher", "Ferientag vor", "dem Tag der."],
      size: 11,
    },
    { title: "Weihnachts\u00ADferien", room: 70, lines: ["Weihnachts-", "ferien"], size: 11 },
  ])("breaks $title into $lines in $room points", ({ title, room, lines, size }) => {
    const wrapped = TextWidth.wrap(title, "900", { size: 22, room, most: 3 });

    expect(wrapped).toEqual({ lines, size });
  });

  it("lets joined words part where the title gets larger that way", () => {
    // Meine Woche's title beside its arrows, on a phone 390 points wide at 310 %.
    const frame = { size: 26, room: 76, most: 2 };

    const wrapped = (text: string, room = frame.room) =>
      TextWidth.wrap(text, "900", { ...frame, room });

    expect(wrapped("21. bis 25.\u00A0Dezember")).toEqual(wrapped("21. bis 25. Dezember"));
    expect(wrapped("23.\u00A0Dezember")).toEqual(wrapped("23. Dezember"));
    expect(wrapped("21. bis 25.\u00A0Dezember", 180)).toEqual({
      lines: ["21. bis", "25.\u00A0Dezember"],
      size: 26,
    });
  });

  it("keeps a title on one line where it runs along a column", () => {
    const frame = { size: 22, room: 180, most: 1 };

    expect(TextWidth.wrap("Tag der Deutschen Einheit", "900", frame).lines).toEqual([
      "Tag der Deutschen Einheit",
    ]);
  });
});

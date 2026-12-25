import { describe, expect, it } from "@effect/vitest";

import { Syllables } from "./Syllables.ts";

const shown = (text: string) => text.replaceAll(Syllables.softHyphen, "|");

describe("Syllables", () => {
  it.each([
    { name: "a word before schr", text: "Unterschrift", broken: "Un|ter|schrift" },
    { name: "a word before schl", text: "Verschlüsselung", broken: "Ver|schlüs|se|lung" },
    { name: "a word before pl", text: "Vertretungsplan", broken: "Ver|tre|tungs|plan" },
    { name: "a word behind ck", text: "Entwicklung", broken: "Ent|wick|lung" },
    { name: "a word with a hyphen", text: "Mathematik-Heft", broken: "Ma|the|ma|tik-Heft" },
    { name: "homework", text: "Hausaufgaben", broken: "Haus|auf|ga|ben" },
    { name: "a long word", text: "Angemeldet am 3.12.", broken: "An|ge|mel|det am 3.12." },
    { name: "words in quotes, before a stop", text: "„Mathematik“.", broken: "„Ma|the|ma|tik“." },
    { name: "a name", text: "Demoschule am Wiesengrund", broken: "De|mo|schu|le am Wie|sen|grund" },
    {
      name: "a word that says where it breaks",
      text: "Haus\u00ADaufgaben",
      broken: "Haus|aufgaben",
    },
  ])("breaks $name at its syllables", ({ text, broken }) => {
    expect(shown(Syllables.ofText(text))).toBe(broken);
    expect(Syllables.whole(Syllables.ofText(text))).toBe(Syllables.whole(text));
  });

  it.each([
    { name: "short words", text: "Noch drei Tage" },
    { name: "an address", text: "magdalena.beispiel@beispielschule.example" },
    { name: "a link", text: "https://beispielschule.example/barrierefreiheit" },
    { name: "a code", text: "Konto demolena-abcdefghij_klmnopqr" },
  ])("leaves $name as written", ({ text }) => {
    expect(Syllables.ofText(text)).toBe(text);
  });
});

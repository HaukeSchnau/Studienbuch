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
    { name: "a word before schn", text: "Durchschnitt", broken: "Durch|schnitt" },
    { name: "a prefix before st", text: "Einstellungen", broken: "Ein|stel|lun|gen" },
    { name: "a prefix before sp", text: "Bildschirmsperre", broken: "Bild|schirm|sper|re" },
    { name: "st without a prefix", text: "Dienstagabend", broken: "Diens|ta|ga|bend" },
    { name: "best before a consonant", text: "Bestleistung", broken: "Best|leis|tung" },
    { name: "erst before a consonant", text: "Erstkorrektur", broken: "Erst|kor|rek|tur" },
    { name: "a prefix before str", text: "Anstrengung", broken: "An|stren|gung" },
    { name: "no prefix at all", text: "Vorgestern", broken: "Vor|ges|tern" },
    { name: "a subject before its note", text: "Deutschnote", broken: "Deutsch|no|te" },
    { name: "a subject in -isch", text: "Englischlehrer", broken: "En|glisch|leh|rer" },
    { name: "two words with a slash", text: "Mathematik/Physik", broken: "Ma|the|ma|tik/Phy|sik" },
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

  it.each([
    { name: "an address alone", words: "lena@beispielschule.example", has: true },
    {
      name: "an address in a sentence",
      words: ["Mail an ", "lena@schule.example", "."],
      has: true,
    },
    { name: "no address", words: ["Noch ", 3, " Tage"], has: false },
  ])("tells $name", ({ words, has }) => {
    expect(Syllables.haveAddress(words)).toBe(has);
  });
});

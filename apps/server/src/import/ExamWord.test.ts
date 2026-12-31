import { assert, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { ExamWord } from "./ExamWord.ts";

it.each([
  { text: "Klausur Q1 Mathematik", word: "Klausur" },
  { text: "2. KLAUSUR", word: "Klausur" },
  { text: "Vokabeltest Unit 3", word: "Test" },
  { text: "Lernkontrolle Nr. 2 (E-Kurs)", word: "Lernkontrolle" },
  // For the few who missed it, however the school writes that.
  { text: "Nachschreibklausur Wiebke", word: ExamWord.resit },
  { text: "Nachklausur", word: ExamWord.resit },
  { text: "Nachholklausur Mathe", word: ExamWord.resit },
  { text: "Nachtermin Klausur", word: ExamWord.resit },
  // The course's own exam, whose note says when its resit is.
  { text: "Klausur Nr. 1, Nachschreibtermin am 12. Januar", word: "Klausur" },
  { text: "Attest für die Nachschreibklausur mitbringen", word: ExamWord.resit },
  { text: "Raum tauschen, Testat folgt", word: undefined },
  { text: "Attest mitbringen", word: undefined },
  { text: "", word: undefined },
])("finds $word in $text", ({ text, word }) => {
  assert.deepStrictEqual(Option.getOrUndefined(ExamWord.of(text)), word);
});

it("finds its own words again, which the store keeps in a text's place", () => {
  assert.deepStrictEqual(
    ExamWord.all.map((word) => Option.getOrUndefined(ExamWord.of(word))),
    [...ExamWord.all],
  );
});

/**
 * The kind of an exam as a school writes it beside the lesson in its plan, such as "Klausur" in a longer
 * note. The note can name somebody, so only the word found in it goes on, in our spelling.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";

export * as ExamWord from "./ExamWord.ts";

/** An exam for the few who missed one. The course it stands in doesn't sit it. */
export const resit = "Nachschreibtermin";

// The first that fits counts: a "Nachschreibklausur" is a resit before it is a Klausur.
const known = [
  { word: resit, stem: /nachschreib|nachklausur|nachtermin/u },
  { word: "Klausur", stem: /klausur/u },
  { word: "Klassenarbeit", stem: /klassenarbeit/u },
  { word: "Lernkontrolle", stem: /lernkontrolle/u },
  { word: "Test", stem: /test(?!\p{L})/u },
];

/** Every word {@link of} answers, for an export's kept phrases. */
export const all: ReadonlyArray<string> = known.map(({ word }) => word);

export const of = (text: string): Option.Option<string> => {
  const comparable = SchoolProfile.comparable(text);

  return Option.map(
    Arr.findFirst(known, ({ stem }) => stem.test(comparable)),
    ({ word }) => word,
  );
};

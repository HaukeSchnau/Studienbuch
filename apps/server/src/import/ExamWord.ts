/**
 * The kind of an exam as a school writes it beside the lesson in its plan, such as "Klausur" in a longer
 * note. The note can name somebody, so only the word found in it goes on, in our spelling.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";

export * as ExamWord from "./ExamWord.ts";

/** An exam for the few who missed one. The course it stands in doesn't sit it. */
export const resit = "Nachschreibtermin";

// The word that comes first counts: "Nachtermin Klausur" is a resit, and "Klausur, Nachtermin am 12." is not. Of
// one place, the first here: a "Nachschreibklausur" is a resit before it is a Klausur.
const known = [
  { word: resit, stem: /nachschreib|nachhol|nachklausur|nachtermin/u },
  { word: "Klausur", stem: /klausur/u },
  { word: "Klassenarbeit", stem: /klassenarbeit/u },
  { word: "Lernkontrolle", stem: /lernkontrolle/u },
  // Neither a "Testat" nor an "Attest".
  { word: "Test", stem: /(?<!at)test(?!\p{L})/u },
];

/** Every word {@link of} answers, for an export's kept phrases. */
export const all: ReadonlyArray<string> = known.map(({ word }) => word);

export const of = (text: string): Option.Option<string> => {
  const comparable = SchoolProfile.comparable(text);

  const found = known.flatMap(({ word, stem }) => {
    const at = comparable.search(stem);

    return at < 0 ? [] : [{ word, at }];
  });

  return Option.map(
    Arr.head(Arr.sortWith(found, ({ at }) => at, Order.Number)),
    ({ word }) => word,
  );
};

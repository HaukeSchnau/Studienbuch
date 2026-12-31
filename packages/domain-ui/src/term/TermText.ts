import * as Arr from "effect/Array";

// What the slip about a new Halbjahr says. Legal cleared each sentence on 25.12.2026, so none changes
// without them.

export * as TermText from "./TermText.ts";

/** A subject whose course doesn't go on, and how many new courses it has instead. */
export interface Missing {
  readonly subject: string;
  readonly instead: number;
}

/** One thing the slip says. */
export interface Said {
  readonly title: string;
  readonly text: string | undefined;
}

const numbers = ["zwei", "drei", "vier", "fünf", "sechs"];

/** The subjects that end without another course, in one sentence, and whether any other course goes on. */
const ended = (subjects: Arr.NonEmptyReadonlyArray<string>, goesOn: boolean): Said => {
  const last = Arr.lastNonEmpty(subjects);
  const others = Arr.initNonEmpty(subjects);

  return {
    title:
      others.length === 0
        ? `${last} fehlt im neuen Halbjahr in deinem Plan.`
        : `${others.join(", ")} und ${last} fehlen im neuen Halbjahr in deinem Plan.`,
    text: goesOn ? "Dein Plan geht mit deinen anderen Kursen weiter." : undefined,
  };
};

const replaced = ({ subject, instead }: Missing): Said =>
  instead === 1
    ? {
        title: `${subject} ist im neuen Halbjahr ein anderer Kurs.`,
        text: "Bis du zustimmst, steht er nicht in deinem Plan.",
      }
    : {
        title: `${subject} hat im neuen Halbjahr ${numbers[instead - 2] ?? String(instead)} Gruppen.`,
        text: "Bis du wählst, steht keine in deinem Plan.",
      };

/** What the slip says of the missing subjects, or that the courses go on where none is. */
export const said = (missing: ReadonlyArray<Missing>, goesOn: boolean): ReadonlyArray<Said> => {
  if (missing.length === 0) {
    return [
      {
        title: "Neues Halbjahr, gleiche Kurse?",
        text: "Dein Plan geht mit deinen bisherigen Kursen weiter, bis du sie änderst. Antwortest du nicht, speichert die App sie nach zwei Schulwochen als deine Kurswahl.",
      },
    ];
  }

  return [
    ...Arr.match(
      missing.flatMap(({ subject, instead }) => (instead === 0 ? [subject] : [])),
      { onEmpty: () => [], onNonEmpty: (subjects) => [ended(subjects, goesOn)] },
    ),
    ...missing.flatMap((each) => (each.instead > 0 ? [replaced(each)] : [])),
  ];
};

/**
 * Where the new Halbjahr has something for the whole Jahrgang, which only an answer brings: on the slip,
 * and under the Halbjahr's days, where the student would miss it.
 */
export const more =
  "Für deinen Jahrgang steht noch etwas im Plan. Es fehlt hier, bis du antwortest.";

export const same = "Stimmt so";

export const change = "Ändern";

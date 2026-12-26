import { SignatureText } from "../signature/SignatureText.ts";

// What a card says of a version of an entry that a change on this device replaced unseen. The legal
// thread cleared each sentence.

export * as ReplacedText from "./ReplacedText.ts";

export type Entry = "homework" | "grade" | "absence";

const entries: Record<Entry, string> = {
  homework: "diese Hausaufgabe",
  grade: "diese Note",
  absence: "diese Fehlzeit",
};

export const text = "Auf einem anderen Gerät stand hier etwas anderes.";

export const changed = (entry: Entry) =>
  `Auf einem anderen Gerät wurde ${entries[entry]} noch geändert.`;

export const signed = (whose: SignatureText.Whose) =>
  `Die ${SignatureText.short(whose)} ${whose === "parent" ? "haben" : "hat"} auch auf einem anderen Gerät unterschrieben.`;

/** Who has to sign once more after a version came back. None for nobody. */
export const signAgain = (teachers: ReadonlyArray<SignatureText.Whose>): string | undefined => {
  const [first, ...others] = teachers;

  if (first === undefined) return undefined;

  return others.length === 0
    ? `Dann muss die ${SignatureText.short(first)} neu unterschreiben.`
    : "Dann müssen die Lehrkräfte neu unterschreiben.";
};

/** Why a deleted absence can't come back: another holds its lessons, all of them or some. */
export const heldElsewhere = (all: boolean) =>
  `Für ${all ? "diese" : "einige dieser"} Stunden gibt es schon eine andere Fehlzeit. Willst du diese hier zurück, lösch zuerst die andere.`;

/** Whose signatures an entry comes back with, in one line. Nobody checks who drew them. */
export const signatures = (signers: ReadonlyArray<SignatureText.Whose>): string | undefined =>
  signers.length === 0
    ? undefined
    : `Unterschriften: ${signers.map(SignatureText.listed).join(", ")}`;

/** What its two choices are called. */
export const choices = {
  text: { take: "Den anderen Text nehmen", leave: "So lassen" },
  signature: { take: "Diese Unterschrift nehmen", leave: "So lassen" },
  deleted: { take: "Wiederherstellen", leave: "Gelöscht lassen" },
  /** A deleted entry that is back: taking it whole would write over what it holds since. */
  back: { leave: "So lassen" },
} as const;

/** For a deleted homework that is back without `count` photos its version holds. */
export const addPhotos = (count: number) => ({
  take: count === 1 ? "Foto wieder hinzufügen" : "Fotos wieder hinzufügen",
  leave: choices.back.leave,
});

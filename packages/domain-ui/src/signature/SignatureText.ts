// How the screens name who signs. No text says or suggests that a drawing proves who drew it.

export * as SignatureText from "./SignatureText.ts";

/** Who signs: the parents, the class teacher, or the teacher of the course with that name. */
export type Whose = "parent" | "classTeacher" | { readonly course: string };

/** "Eltern", "Klassenlehrkraft", "Lehrkraft für Deutsch". */
export const short = (whose: Whose) =>
  whose === "parent"
    ? "Eltern"
    : whose === "classTeacher"
      ? "Klassenlehrkraft"
      : `Lehrkraft für ${whose.course}`;

/** "Eltern", "Klassenlehrkraft", "Deutsch", for a list of them. */
export const listed = (whose: Whose) =>
  whose === "parent" || whose === "classTeacher" ? short(whose) : whose.course;

/** "Unterschrift der Eltern", "Unterschrift der Lehrkraft für Deutsch". */
export const of = (whose: Whose) => `Unterschrift der ${short(whose)}`;

/** Who signs first: a teacher signs under the parents' signature. */
export const order = (byClassTeacher: boolean) =>
  `Zuerst die Eltern, dann die ${byClassTeacher ? "Klassenlehrkraft" : "Lehrkräfte"}`;

/** What the student does before someone signs. */
export const handOver = (whose: Whose) =>
  whose === "parent"
    ? "Gib das Gerät jetzt deinen Eltern."
    : `Gib das Gerät jetzt deiner ${whose === "classTeacher" ? short(whose) : "Lehrkraft"}.`;

/** Over printed signatures. The legal thread's wording (D139). */
export const unverified =
  "Unterschriften sind gezeichnet und nicht geprüft. Ob eine Fehlzeit entschuldigt ist, entscheidet die Schule.";

/** Next to the pad, for the person who signs. The legal thread's wording (D139). */
export const privacy =
  "Die Unterschrift wird verschlüsselt gespeichert. Nur die Geräte dieses Kontos können sie lesen.";

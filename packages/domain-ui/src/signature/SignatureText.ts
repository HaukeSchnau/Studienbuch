import type { Signature } from "@stu/core";

// How the screens name who signs. No text says or suggests that a drawing proves who drew it.

export * as SignatureText from "./SignatureText.ts";

const signers = {
  parent: { short: "Eltern", of: "Unterschrift der Eltern", hand: "deinen Eltern" },
  teacher: { short: "Lehrkraft", of: "Unterschrift der Lehrkraft", hand: "deiner Lehrkraft" },
} as const satisfies Record<Signature.Signer, Readonly<Record<string, string>>>;

/** "Eltern", "Lehrkraft". */
export const short = (signer: Signature.Signer) => signers[signer].short;

/** "Unterschrift der Eltern", "Unterschrift der Lehrkraft". */
export const of = (signer: Signature.Signer) => signers[signer].of;

/** What the student does before someone signs. */
export const handOver = (signer: Signature.Signer) =>
  `Gib das Gerät jetzt ${signers[signer].hand}.`;

/** Over printed signatures. The legal thread's wording (D139). */
export const unverified =
  "Unterschriften sind gezeichnet und nicht geprüft. Ob eine Fehlzeit entschuldigt ist, entscheidet die Schule.";

/** Next to the pad, for the person who signs. The legal thread's wording (D139). */
export const privacy =
  "Die Unterschrift wird verschlüsselt gespeichert. Nur die Geräte dieses Kontos können sie lesen.";

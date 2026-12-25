import * as Option from "effect/Option";

import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { NotebookKeys } from "./NotebookKeys.ts";

// Where a student may go on without a Notfallkarte, and what they risk, said where they decline one
// and where their address goes while they have none.

export * as WithoutCard from "./WithoutCard.ts";

/** What still opens the notebook without a card, as the server last said. */
export type Left = "this-device" | "passkey" | "unknown";

export const onlyPasskey =
  "Dann ist dein Passkey dein einziger Weg zurück. Verlierst du ihn oder das Konto, in dem er liegt, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht.";

/** `loss`: how the student could lose it on this device (`NotebookKeys.lossHere`). */
export const risk = (left: Left, loss: string) => {
  switch (left) {
    case "this-device":
      return `Dann hängt dein Notizbuch an diesem Gerät. ${loss} Niemand kann sie zurückholen, auch Studienbuch nicht. Stundenplan und Kurse kommen zurück, deine Einträge nicht.`;
    case "passkey":
      return onlyPasskey;
    case "unknown":
      return `Dann kommst du vielleicht nur noch mit diesem Gerät an dein Notizbuch. ${loss} Niemand kann sie zurückholen, auch Studienbuch nicht.`;
  }
};

/**
 * Why the first start can't end without a Notfallkarte here, if it can't: this browser deletes the
 * notebook by itself, no passkey opens it as far as the server said, and the account can make a card
 * now (`KeysState.cardWaits`). Hauke's decision and legal's words of 25.12.2026.
 */
export const needsCard = (
  risk: StoragePersistence.Risk,
  summary: Option.Option<NotebookKeys.Summary>,
  cardWaits: boolean,
): Option.Option<string> => {
  if (cardWaits || Option.exists(summary, NotebookKeys.opensWithPasskey)) return Option.none();

  switch (risk) {
    case "browser":
      return Option.some(
        "In diesem Browser brauchst du die Karte: Er kann Studienbuch von selbst löschen, und dann wären deine Einträge ohne sie weg. Du kannst den Code auch einfach abschreiben.",
      );
    case "window":
      return Option.some(
        "In einem privaten Fenster brauchst du die Karte: Wenn du es schließt oder neu lädst, sind deine Einträge ohne sie weg. Du kannst den Code auch einfach abschreiben.",
      );
    case "app":
    case "none":
      return Option.none();
  }
};

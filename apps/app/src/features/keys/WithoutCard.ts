// What a student without a Notfallkarte risks, said where they decline one and where their address
// goes while they have none.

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

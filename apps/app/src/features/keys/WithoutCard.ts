// What a student without a Notfallkarte risks, said where they decline one and where their address
// goes while they have none.

export * as WithoutCard from "./WithoutCard.ts";

/** What still opens the notebook without a card, as the server last said. */
export type Left = "this-device" | "passkey" | "unknown";

export const risk: Record<Left, string> = {
  "this-device":
    "Dann hängt dein Notizbuch an diesem Gerät. Geht es verloren oder kaputt, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht. Stundenplan und Kurse kommen zurück, deine Einträge nicht.",
  passkey:
    "Dann ist dein Passkey dein einziger Weg zurück. Verlierst du ihn oder das Konto, in dem er liegt, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht.",
  unknown:
    "Dann kommst du nur mit diesem Gerät oder einem Passkey wieder an dein Notizbuch. Gehen beide verloren, sind deine Einträge weg. Niemand kann sie zurückholen, auch Studienbuch nicht.",
};

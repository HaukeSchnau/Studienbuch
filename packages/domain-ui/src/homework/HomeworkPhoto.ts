import * as Data from "effect/Data";

export * as HomeworkPhoto from "./HomeworkPhoto.ts";

/** What there is of a photo to show. */
export type Picture = Data.TaggedEnum<{
  /** An address the screen draws from. */
  Here: { readonly uri: string };
  /** On its way, or still being read. `offline` while it waits for a connection. */
  Loading: { readonly offline: boolean };
  /** The server has it no more. */
  Missing: {};
}>;

export const Picture = Data.taggedEnum<Picture>();

export interface Photo {
  readonly id: string;
  /** Its size in pixels. */
  readonly width: number;
  readonly height: number;
  readonly picture: Picture;
}

/** "Foto 1 von 2", or "Foto" where it is the only one. */
export const name = (index: number, count: number) =>
  count === 1 ? "Foto" : `Foto ${String(index + 1)} von ${String(count)}`;

/** How a row's name for a screen reader ends: ", mit Foto", ", mit 2 Fotos", or nothing. */
export const spoken = (count: number) =>
  count === 0 ? "" : count === 1 ? ", mit Foto" : `, mit ${String(count)} Fotos`;

export const sentences = {
  /** Legal's, wherever a photo is added (roadmap design/legal-answers-1224.md). */
  onlyTasks: "Fotografiere nur deine Aufgaben, keine Personen.",
  /** Legal's too, below it on Android, whose camera apps may save what they take. */
  ownCopy: "Deine Kamera-App kann eine eigene Kopie in der Galerie behalten.",
  loading: "Foto lädt",
  offline: "Das Foto kommt, sobald du wieder Netz hast.",
  missing: "Foto nicht verfügbar. Vielleicht ist es noch auf einem anderen Gerät.",
  Unreadable: "Dieses Foto lässt sich hier nicht öffnen. Nimm ein anderes.",
  TooLarge: "Dieses Foto ist zu groß. Nimm ein anderes.",
} as const;

/** Asked before a photo goes, in the hand and on the page. */
export const removal = {
  title: "Foto entfernen?",
  text: "Es verschwindet aus Studienbuch, auf allen deinen Geräten.",
  proceed: "Entfernen",
} as const;

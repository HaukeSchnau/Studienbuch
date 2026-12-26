import { DateText } from "@stu/core";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { Dates } from "../../ui/Dates.ts";
import { Offline } from "./Offline.ts";

// What the notices above the screens say about the changes that wait, by where the device keeps
// them. The legal thread approved the words on 25.12.2026.

export * as Kept from "./Kept.ts";

/**
 * Where the changes that wait are: in the device's database, or only in the page's memory, on a
 * public computer or in a private window, where a reload or a closed window deletes them.
 */
export type Place = "device" | "public computer" | "private window";

/** Where this device keeps them, given how it stores data, `None` until the browser says. */
export const place = (
  publicComputer: boolean,
  storage: Option.Option<StoragePersistence.State>,
): Place => {
  if (publicComputer) return "public computer";

  return Option.contains(storage, "memory only") ? "private window" : "device";
};

const whileOpen = "nur, solange dieses Fenster offen ist und du es nicht neu lädst.";

/** The server needs a newer app, and `waiting` changes wait. */
export const outdated = (waiting: number, kept: Place) => {
  const stopped = "Diese Version kann nicht mehr abgleichen.";
  const one = waiting === 1;

  if (kept === "device") {
    const waits = waiting === 0 ? "Deine Einträge bleiben" : Offline.waitingText(waiting);

    return `${stopped} ${waits} auf diesem Gerät und ${one ? "kommt" : "kommen"} an, sobald du die App aktualisierst.`;
  }

  if (waiting === 0) return `${stopped} Lade die Seite neu.`;

  const lost = one
    ? "1 Änderung steht nur in diesem Fenster und geht beim Neuladen verloren."
    : `${String(waiting)} Änderungen stehen nur in diesem Fenster und gehen beim Neuladen verloren.`;

  // A public computer gets no file (`EntriesRow`).
  const rescue =
    kept === "public computer"
      ? "Schreib sie dir vorher ab."
      : "Sichere sie vorher als PDF oder schreib sie dir ab.";

  return `${stopped} ${lost} ${rescue}`;
};

/** The session ended. A new password, a new card or an operator ends one too; the device can't tell. */
export const signedOut = (kept: Place) =>
  kept === "device"
    ? "Du bist auf diesem Gerät abgemeldet. Deine Einträge bleiben hier und gleichen sich wieder ab, sobald du dich anmeldest. Kommt dir das seltsam vor, schau danach unter „Geräte und Schlüssel“ nach."
    : `Du bist auf diesem Gerät abgemeldet. Deine Einträge bleiben ${whileOpen} Melde dich hier wieder an, dann gleichen sie sich ab.`;

/** Another device renewed the notebook's key, so this one sends nothing until it's unlocked again. */
export const keyBehind = (kept: Place) => {
  const renewed = "Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel bekommen.";

  return kept === "device"
    ? `${renewed} Bis du es hier noch einmal entsperrst, bleiben deine neuen Einträge auf diesem Gerät.`
    : `${renewed} Entsperre es hier noch einmal, dann gleichen sich deine Einträge ab. Bis dahin bleiben sie ${whileOpen}`;
};

/** How the student keeps entries this window would lose. A public computer gets no file. */
const rescue: Record<Exclude<Place, "device">, string> = {
  "public computer": "Schreib sie dir ab und schreib uns, dann helfen wir dir.",
  "private window":
    "Sichere sie als PDF oder schreib sie dir ab, und schreib uns, dann helfen wir dir.",
};

/** The device's key isn't the account's, so nothing it writes is sent. */
export const notTheAccounts = (kept: Place) => {
  const stays =
    kept === "device"
      ? "auf diesem Gerät. Schreib uns, dann helfen wir dir."
      : `${whileOpen} ${rescue[kept]}`;

  return `Dein Notizbuch passt nicht zu deinem Konto. Deine neuen Einträge bleiben ${stays}`;
};

/** After a restore of the server, nothing goes out before the student confirms their devices. */
export const unreviewed = (kept: Place) => {
  const waits =
    "Wir mussten unseren Server auf einen älteren Stand zurücksetzen. Deine neuen Einträge warten auf diesem Gerät, bis du kurz bestätigst, welche Geräte dir gehören.";

  return kept === "device"
    ? waits
    : `${waits} Mach das am besten gleich: In diesem Fenster bleiben sie nur, solange es offen ist und du es nicht neu lädst.`;
};

/** Where the student confirms their devices when this one can't, for a page below the notice. */
export const confirmElsewhere = (restoredTo: Option.Option<DateTime.Utc>) => {
  const used = Option.isSome(restoredTo) ? "seitdem" : "zuletzt";

  return `Öffne Studienbuch auf dem anderen Gerät, das du ${used} benutzt hast, und bestätige dort kurz, welche Geräte dir gehören. Hast du es nicht mehr? Dann hol dir Hilfe.`;
};

/** Only another device can confirm. With the day of the backup where the server knows it. */
export const onTheOtherDevice = (restoredTo: Option.Option<DateTime.Utc>, kept: Place) => {
  const state = Option.match(restoredTo, {
    onNone: () => "einen älteren Stand",
    onSome: (at) => `den Stand vom ${DateText.formal(Dates.date(at))}`,
  });

  const confirm = `Wir mussten unseren Server auf ${state} zurücksetzen. Deine neuen Einträge warten auf diesem Gerät. ${confirmElsewhere(restoredTo)}`;

  return kept === "device"
    ? confirm
    : `${confirm} Lass dieses Fenster so lange offen und lade es nicht neu, sonst sind deine neuen Einträge weg.`;
};

/** This build can't run a change, which holds back those after it. In a browser an update reloads. */
export const stuck = (kept: Place) =>
  kept === "device"
    ? "Eine Änderung hält deine neuen Einträge auf diesem Gerät auf. Meist hilft ein Update der App. Sichere deine Einträge bis dahin als PDF."
    : `Eine Änderung hält deine neuen Einträge auf. Sie stehen nur in diesem Fenster. Lade es nicht neu und schließ es nicht, sonst sind sie weg. ${rescue[kept]}`;

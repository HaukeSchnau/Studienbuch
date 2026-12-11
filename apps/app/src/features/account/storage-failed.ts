import * as Option from "effect/Option";

/**
 * What `StorageFailedScreen` says on a phone, whose keychain failed while the app started. The app
 * can't restart itself there, so the student does. `storage-failed.web.ts` is the browser's.
 */
export const storageFailed = {
  problem: "Studienbuch kommt gerade nicht an den Schlüsselbund dieses Geräts.",
  hint: "Schließ Studienbuch ganz und öffne es neu. Hilft das nicht, starte das Gerät neu.",
  reload: Option.none<() => void>(),
};

import * as Option from "effect/Option";

const problem = "Studienbuch kommt in diesem Browser gerade nicht an seine Daten.";

/**
 * What `StorageFailedScreen` says in a browser whose storage failed while the app started: its
 * IndexedDB, which another tab or a hiccup can make fail for a while, or all of the site's storage,
 * which some private windows and the browser's settings block.
 */
export const storageFailed = {
  problem: { keychain: problem, database: problem },
  hint: "Lade die Seite neu. Hilft das nicht, blockiert der Browser vielleicht Website-Daten, wie manche privaten Fenster. Erlaube sie für diese Seite oder öffne Studienbuch in einem normalen Fenster.",
  reload: Option.some(() => window.location.reload()),
};

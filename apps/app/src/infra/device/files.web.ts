import * as Effect from "effect/Effect";

// A browser has no backups to leave and no keychain that outlives the site's data.

export const excludeDatabases = Effect.succeedNone;

/** A page can't empty the browser's HTTP cache, which keeps no API answer: they all say no-store. */
export const clearUrlCache = Effect.void;

/** The browser saves the file itself, and the page's copy goes with its object URL (`download`). */
export const clearPrinted = Effect.void;

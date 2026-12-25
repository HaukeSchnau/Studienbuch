import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Platform } from "react-native";

import { keepsDatabases } from "../sqlite/database.ts";
import { Logging } from "../telemetry/Logging.ts";

// A browser may delete an origin's storage under pressure, the outbox included, unless the origin
// may keep it (client-platform.md, open risk 3). Phones keep an app's files until it is removed.

export * as StoragePersistence from "./StoragePersistence.ts";

/**
 * Whether this device keeps its data, a browser may delete it, or it lives in memory only: on a
 * public computer, or in a private window, which offers no OPFS.
 */
export type State = "kept" | "may be deleted" | "memory only";

const ask = () =>
  "storage" in navigator && "persist" in navigator.storage
    ? // A browser that refuses to answer keeps nothing for sure.
      navigator.storage.persist().catch(() => false)
    : Promise.resolve(false);

/**
 * The browser's answer when the app asks to keep its data. Reading it asks: Chrome and Safari
 * decide by how the site is used, and Firefox asks the person once. Memory keeps nothing to ask
 * about.
 */
export const current = (publicComputer: boolean) =>
  Effect.flatMap(keepsDatabases, (kept): Effect.Effect<State> => {
    if (publicComputer || !kept) return Effect.succeed("memory only");

    return Platform.OS === "web"
      ? Effect.map(Effect.promise(ask), (persisted): State =>
          persisted ? "kept" : "may be deleted",
        )
      : Effect.succeed("kept");
  });

/** `current` for screens, asked once. */
export const state = Atom.family((publicComputer: boolean) =>
  Logging.runtime.atom(current(publicComputer)).pipe(Atom.keepAlive),
);

/**
 * What takes an account's data from this device besides losing it: the `browser`, which may delete
 * it by itself, Safari after seven days of use without a visit, deleting the `app`, or closing a
 * private `window`.
 */
export type Risk = "browser" | "app" | "window" | "none";

/**
 * Safari's home screen version. WebKit refuses it lasting storage but doesn't expect to delete its
 * data (webkit.org/blog/10218), which goes with the icon, as an app's does. On iOS 27 it survived
 * clearing the website data in Safari; a simulator can't show what clearing it in Settings does.
 */
const onHomeScreen = () => "standalone" in navigator && navigator.standalone === true;

/**
 * `Risk` for screens. A browser counts until it promised to keep the data: Firefox asks the person,
 * and gives no answer while its question stays open.
 */
export const risk = Atom.family((publicComputer: boolean) =>
  Atom.make((get): Risk => {
    if (Platform.OS !== "web") return "app";

    const now = AsyncResult.value(get(state(publicComputer)));

    // A public computer chose memory, and starts no notebook without another way in.
    if (Option.contains(now, "memory only")) return publicComputer ? "none" : "window";

    if (onHomeScreen()) return "app";

    return Option.contains(now, "kept") ? "none" : "browser";
  }),
);

import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";

import { Newest } from "../../infra/updates/Newest.ts";
import { Links } from "../../ui/Links.ts";

// The update banner's way to a build the server accepts, on the phones.

export * as UpdateAction from "./UpdateAction.ts";

export const label = "Aktualisieren";

// On the phones `Links.press` opens the page on press.
const toStore = Links.press(Links.store);

/** Restarts into a newer update when the server has one for this build, or else opens the store. */
export const press = Atom.fn<void>()(() =>
  Effect.flatMap(Newest.run, (restarts) =>
    restarts ? Effect.void : Effect.sync(() => toStore.onPress?.()),
  ),
);

import * as Atom from "effect/reactivity/Atom";

/** A browser doesn't tell a page about its screen reader. */
export const screenReaderOn = Atom.make(false);

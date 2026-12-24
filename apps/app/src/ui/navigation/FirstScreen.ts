import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { type ReactNode, useEffect } from "react";

import { useShownOnce } from "./useShownOnce.ts";

// The phones' tab bar builds every tab at start, and the tabs behind the Übersicht read and render
// beside it. They wait until the Übersicht has shown its content, then build in the next frame, so
// a tab is ready before the student taps it. Unkept, the signal resets once the tabs have been gone
// for a moment, so a sign-in after a sign-out waits again. The web's bar needs none of it.

export * as FirstScreen from "./FirstScreen.ts";

const shown = Atom.make(false);

/** Rendered by the Übersicht with its content: from the next frame on, the other tabs build. */
export function Shown() {
  useShown();

  return null;
}

/** Sets the signal in the frame after the calling component first commits. */
export function useShown() {
  const show = useAtomSet(shown);

  useEffect(() => {
    const frame = requestAnimationFrame(() => show(true));

    return () => cancelAnimationFrame(frame);
  }, [show]);
}

/** A tab's content behind the Übersicht: it builds once the Übersicht has shown, or once in front. */
export function Tab({ children }: { readonly children: ReactNode }) {
  return useTabBuilt() ? children : null;
}

/** Whether a tab behind the Übersicht builds its content yet. */
export function useTabBuilt() {
  const front = useShownOnce();

  return useAtomValue(shown) || front;
}

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { useNavigation } from "expo-router";
import { type ReactNode, useEffect } from "react";
import { Platform } from "react-native";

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

/**
 * Sets the signal in the frame after the calling component first commits. Our own bar on Android gets
 * its missing tabs then, as the system's bar does by itself: expo-router's slot otherwise knows a tab
 * only from its first visit. The tab navigator itself adds them, because `router.prefetch` puts a
 * second root screen into the stack of a tab that is already there.
 */
export function useShown() {
  const show = useAtomSet(shown);
  const navigation = useNavigation();

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      show(true);

      if (Platform.OS !== "android") return;

      const bar = navigation.getParent();
      const { routes = [], routeNames = [] } = bar?.getState() ?? {};

      for (const name of routeNames) {
        if (!routes.some((route) => route.name === name)) bar?.preload(name);
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [show, navigation]);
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

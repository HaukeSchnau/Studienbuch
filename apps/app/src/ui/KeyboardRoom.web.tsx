/// <reference lib="dom" />
import { type ComponentRef, useEffect, useRef, useSyncExternalStore } from "react";
import { type ScrollView, View } from "react-native";

import type { KeyboardRoomProps } from "./KeyboardRoom.tsx";

const subscribe = (onChange: () => void) => {
  const viewport = globalThis.visualViewport;

  viewport?.addEventListener("resize", onChange);

  return () => viewport?.removeEventListener("resize", onChange);
};

/** From this scale on the student zoomed in, and less of the page shows without any keyboard. */
const zoomed = 1.01;

// Rounded, because a zoomed page answers with fractions that change on every step. A page the student
// zoomed into shows less of itself without any keyboard, so there the whole window counts.
const visible = () => {
  const viewport = globalThis.visualViewport ?? undefined;

  return viewport === undefined || viewport.scale > zoomed
    ? globalThis.innerHeight
    : Math.round(viewport.height);
};

/**
 * KeyboardRoom.tsx in the browser. A phone's browser lays its keyboard over the page and only shrinks
 * the visible part of it.
 */
export const useRoomHeight = () => useSyncExternalStore(subscribe, visible, () => 0);

/**
 * Keeps the field someone types in between the page's top and its button as the keyboard comes and goes:
 * the browser brought it into view before the page ended at the keyboard.
 */
export function useFieldInView() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    // By the next frame the page has its new height.
    const follow = () =>
      requestAnimationFrame(() => {
        const field = document.activeElement;

        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
          field.scrollIntoView({ block: "center" });
          // iOS also pushed the whole page up under the keyboard, which leaves a gap now that it's shorter.

          if ((globalThis.visualViewport?.scale ?? 1) <= zoomed) globalThis.scrollTo(0, 0);
        }
      });

    return subscribe(follow);
  }, []);

  // The browser finds the scroll view by itself.
  return { ref };
}

export function KeyboardRoom({ style, children }: KeyboardRoomProps) {
  const height = useRoomHeight();

  return <View style={[style, { flexGrow: 0, flexBasis: height }]}>{children}</View>;
}

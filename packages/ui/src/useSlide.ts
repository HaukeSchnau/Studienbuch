import { type ComponentRef, useRef } from "react";
import type { GestureResponderEvent, View } from "react-native";

import { useLayout } from "./useLayout.ts";

/** The finger goes this far sideways before it takes the switch, so a tap or a scroll never does. */
const grip = 6;

interface Slide {
  readonly x: number;
  readonly y: number;
  /** The row's left edge on the screen, once measured. */
  left?: number;
  /** The part the finger reached last. */
  reached?: number;
}

/**
 * A finger that slides across a row of `count` equal parts, such as `Segments`. `onReach` hears each
 * part it comes to, once, and the part it went down on. Spread `handlers` on the row and give it `ref` and `onLayout`; `width` is
 * the row's, `undefined` until its first layout.
 */
export function useSlide(count: number, onReach: (index: number, from: number) => void) {
  const { layout, onLayout } = useLayout();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const slide = useRef<Slide>(undefined);

  const handlers = {
    // Only notes where the finger went down. The part under it keeps the press.
    onStartShouldSetResponderCapture: ({ nativeEvent }: GestureResponderEvent) => {
      const started: Slide = { x: nativeEvent.pageX, y: nativeEvent.pageY };

      slide.current = started;
      ref.current?.measureInWindow((left) => {
        started.left = left;
      });

      return false;
    },
    onMoveShouldSetResponderCapture: ({ nativeEvent }: GestureResponderEvent) => {
      const started = slide.current;

      if (started === undefined) return false;

      const across = Math.abs(nativeEvent.pageX - started.x);

      return across > grip && across > Math.abs(nativeEvent.pageY - started.y);
    },
    onResponderMove: ({ nativeEvent }: GestureResponderEvent) => {
      const { current } = slide;

      if (current?.left === undefined || layout === undefined) return;

      const { left, x } = current;

      const partAt = (pageX: number) =>
        Math.max(0, Math.min(count - 1, Math.floor(((pageX - left) / layout.width) * count)));

      const index = partAt(nativeEvent.pageX);

      if (index === current.reached) return;

      current.reached = index;
      onReach(index, partAt(x));
    },
    // The list around it doesn't take the finger back halfway.
    onResponderTerminationRequest: () => false,
  };

  return { ref, onLayout, width: layout?.width, handlers };
}

import { type ComponentRef, useEffect, useRef } from "react";
import type { ScrollView } from "react-native";

export interface Rail {
  /** One item's width. */
  readonly cell: number;
  /** The width the items scroll through. */
  readonly room: number;
  /** Where the first item starts. */
  readonly start: number;
}

/**
 * Keeps the item at `index` of a row that scrolls sideways in view: at once when the row appears,
 * gliding when another one is chosen, such as the half-hidden one at the edge.
 */
export function useRail(index: number, { cell, room, start }: Rail) {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const x = Math.max(0, start + (index + 0.5) * cell - room / 2);
  const shown = useRef(index);

  useEffect(() => {
    if (shown.current === index) return;

    shown.current = index;
    ref.current?.scrollTo({ x, animated: true });
  }, [index, x]);

  return {
    ref,
    // Before the row has its width there is nowhere to scroll to.
    onContentSizeChange: () => {
      if (index > 0) ref.current?.scrollTo({ x, animated: false });
    },
  };
}

import { type ComponentRef, useRef, useState } from "react";
import type { LayoutChangeEvent, LayoutRectangle, View } from "react-native";

/** Where the backpack stands on its page, and where the page stands below the bar with the plus. */
export interface Ways {
  readonly page: LayoutRectangle;
  /** The backpack's corner on the page. */
  readonly x: number;
  readonly y: number;
}

/**
 * Measures the page and the backpack on it each time the page changes its size, as when a phone folds. A
 * browser tells a view's own layout only when its size changes, and the backpack only moves.
 */
export function useWayToPlus() {
  const page = useRef<ComponentRef<typeof View>>(null);
  const art = useRef<ComponentRef<typeof View>>(null);
  const [ways, setWays] = useState<Ways>();

  return {
    page,
    art,
    ways,
    onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      page.current?.measureInWindow((left, top) =>
        art.current?.measureInWindow((x, y) => setWays({ page: layout, x: x - left, y: y - top })),
      );
    },
  };
}

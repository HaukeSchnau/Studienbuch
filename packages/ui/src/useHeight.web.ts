/// <reference lib="dom" />
import { useCallback, useState, type ComponentRef } from "react";
import { flushSync } from "react-dom";
import type { View } from "react-native";

/**
 * useHeight.ts on the web. React Native for the web reports `onLayout` a task after the browser
 * painted; a ResizeObserver answers between layout and paint, and `flushSync` renders its answer
 * in that same frame.
 */
export function useHeight() {
  const [height, setHeight] = useState<number | undefined>(undefined);

  const ref = useCallback((view: ComponentRef<typeof View> | null) => {
    const element: unknown = view;

    if (!(element instanceof HTMLElement)) return;

    const observer = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];

      if (size !== undefined) flushSync(() => setHeight(size.blockSize));
    });

    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  return { height, props: { ref } };
}

/// <reference lib="dom" />
import { useCallback, useRef, useState, type ComponentRef } from "react";
import { flushSync } from "react-dom";
import type { View } from "react-native";

/**
 * A view's height for AuthCard.web.tsx. React Native for the web reports `onLayout` a task after
 * the browser painted; a ResizeObserver answers between layout and paint, and `flushSync` renders
 * its answer in that same frame.
 */
export function useHeight() {
  const [height, setHeight] = useState<number | undefined>(undefined);
  const observer = useRef<ResizeObserver | undefined>(undefined);

  // React Native for the web merges refs and drops a ref callback's cleanup, so the observer ends
  // when the ref is called with `null`.
  const ref = useCallback((view: ComponentRef<typeof View> | null) => {
    observer.current?.disconnect();
    observer.current = undefined;

    const element: unknown = view;

    if (!(element instanceof HTMLElement)) return;

    observer.current = new ResizeObserver(([entry]) => {
      const size = entry?.borderBoxSize[0];

      if (size !== undefined) flushSync(() => setHeight(size.blockSize));
    });

    observer.current.observe(element);
  }, []);

  return { height, props: { ref } };
}

import { type ComponentRef, useLayoutEffect, useRef, useState } from "react";
import type { LayoutChangeEvent, View } from "react-native";

import { Frame } from "./Frame.ts";

/**
 * How wide a view is, for what is fitted into it. It is known before the view first shows, so nothing
 * jumps; only the render before that takes the page's width for it. Spread `view` on it.
 */
export function useWidth() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const page = Frame.useFrame().width;
  const [width, setWidth] = useState(page);

  useLayoutEffect(() => {
    if (ref.current !== null) setWidth(ref.current.offsetWidth);
  }, []);

  return {
    width,
    view: {
      ref,
      onLayout: ({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width),
    },
  };
}

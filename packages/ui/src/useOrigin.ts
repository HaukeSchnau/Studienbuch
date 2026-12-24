import { type ComponentRef, useLayoutEffect, useRef, useState } from "react";
import type { View } from "react-native";

/** Where a view lies in the window, measured again whenever `needed` turns true. */
export function useOrigin(needed: boolean) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [origin, setOrigin] = useState<{ readonly x: number; readonly y: number } | undefined>();

  useLayoutEffect(() => {
    if (needed) ref.current?.measureInWindow((x, y) => setOrigin({ x, y }));
  }, [needed]);

  return { ref, origin: needed ? origin : undefined };
}

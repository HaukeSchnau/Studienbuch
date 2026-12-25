import { type ComponentRef, useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { elementOf } from "./element-of.web.ts";
import type { FallProps } from "./Fall.tsx";

/** Fall.tsx on the web. The browser rests it in a hidden tab by itself. */
export function Fall({ height, seconds, runs, children }: FallProps) {
  const layer = useFall({ height, seconds, runs });

  return (
    <View ref={layer} style={styles.fall}>
      {children}
    </View>
  );
}

/**
 * Moves the view behind the ref. A script's animation keeps its place while the screen is hidden behind
 * another tab, where a CSS animation would start over.
 */
export function useFall({ height, seconds, runs }: Omit<FallProps, "children">) {
  const layer = useRef<ComponentRef<typeof View>>(null);
  const fall = useRef<Animation>(undefined);

  useEffect(() => {
    fall.current = elementOf(layer.current)?.animate(
      { transform: ["translateY(0)", `translateY(${String((height * longest) / seconds)}px)`] },
      { duration: longest * 1000 },
    );

    return () => fall.current?.cancel();
  }, [height, seconds]);

  useEffect(() => {
    if (runs) fall.current?.play();
    else fall.current?.pause();
  }, [runs]);

  return layer;
}

/** An hour, as on the phones. */
const longest = 3600;

const styles = StyleSheet.create({
  fall: { position: "absolute", top: 0, left: 0 },
});

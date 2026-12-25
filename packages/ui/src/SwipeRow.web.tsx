import { StyleSheet, View } from "react-native";

import type { SwipeRowProps } from "./SwipeRow.tsx";
import { useSwipeRow } from "./useSwipeRow.web.ts";

/** SwipeRow.tsx on the web, with pointer events and a CSS transition, for a finger or a mouse. */
export function SwipeRow({
  under,
  onPass,
  onSwipe,
  disabled = false,
  style,
  children,
}: SwipeRowProps) {
  const { row, band, handlers } = useSwipeRow({ onPass, onSwipe, disabled });

  return (
    <View {...handlers} style={styles.window}>
      <View ref={band} aria-hidden style={[StyleSheet.absoluteFill, styles.band]}>
        {under}
      </View>
      <View ref={row} style={style}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down scroll the page, and a drag selects no text.
  window: { touchAction: "pan-y", userSelect: "none" },
  band: { visibility: "hidden", pointerEvents: "none" },
});

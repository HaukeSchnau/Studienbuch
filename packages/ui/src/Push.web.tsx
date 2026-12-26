import { StyleSheet, View } from "react-native";

import type { PushProps } from "./Push.tsx";
import { useSwipeRow } from "./useSwipeRow.web.ts";

/** Push.tsx on the web, with pointer events and a CSS transition, for a finger or a mouse. */
export function Push({ children, onPass, onSwipe, disabled, turn }: PushProps) {
  const { row, handlers } = useSwipeRow({ onPass, onSwipe, disabled, turn });

  return (
    <View {...handlers} ref={row} style={styles.pushed}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down scroll the page, and a drag selects no text.
  pushed: { touchAction: "pan-y", userSelect: "none" },
});

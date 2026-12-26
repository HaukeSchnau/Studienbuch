import { StyleSheet, View } from "react-native";

import type { SwingProps } from "./Swing.tsx";
import { useSwing } from "./useSwing.web.ts";

/** Swing.tsx on the web, with frames of its own, so the web loads no Reanimated. */
export function Swing({ onPass, style, children }: SwingProps) {
  const { hanging, handlers } = useSwing(onPass);

  return (
    <View ref={hanging} aria-hidden {...handlers} style={[style, styles.hangs]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down stay with the browser's scrolling.
  hangs: { touchAction: "pan-y", userSelect: "none", cursor: "pointer" },
});

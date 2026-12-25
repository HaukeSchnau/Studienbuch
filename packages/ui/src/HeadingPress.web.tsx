import { StyleSheet, View } from "react-native";

import type { HeadingPressProps } from "./HeadingPress.tsx";
import { Press } from "./Press.tsx";

/** HeadingPress.tsx on the web, as a button in a heading, which says what a tap does by itself. */
export function HeadingPress({ label, onPress, style, ref, children }: HeadingPressProps) {
  return (
    <View role="heading" aria-level={2} style={style}>
      <Press
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={[style, styles.press]}
      >
        {children}
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({ press: { cursor: "pointer" } });

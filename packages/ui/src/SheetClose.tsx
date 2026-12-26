import { type StyleProp, StyleSheet, type ViewStyle } from "react-native";

import { Icon } from "./Icon.tsx";
import { Press } from "./Press.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface SheetCloseProps {
  readonly onPress: () => void;
  readonly style?: StyleProp<ViewStyle>;
}

/** The cross at a sheet's top right. It closes the sheet and keeps a draft. */
export function SheetClose({ onPress, style }: SheetCloseProps) {
  const { color } = Theme.useTheme();

  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Schließen"
      onPress={onPress}
      style={({ pressed }) => [styles.close, pressed ? styles.pressed : null, style]}
    >
      <Icon name="cross" color={color.inkSoft} />
    </Press>
  );
}

const styles = StyleSheet.create({
  close: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  pressed: { opacity: 0.6 },
});

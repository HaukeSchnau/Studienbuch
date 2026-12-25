import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { Press } from "./Press.tsx";

export interface HeadingPressProps {
  /** What a screen reader says, such as "Hausaufgaben, 3 offen". */
  readonly label: string;
  /** What a tap does, for the phones' screen readers, which call this a heading, not a button. */
  readonly hint: string;
  readonly onPress: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/**
 * A section's title that opens the section's own page. It stays a heading, so a screen reader jumps
 * to it. The phones know one role per element; the web puts the button in the heading.
 */
export function HeadingPress({ label, hint, onPress, style, children }: HeadingPressProps) {
  return (
    <Press
      accessibilityRole="header"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={style}
    >
      {children}
    </Press>
  );
}

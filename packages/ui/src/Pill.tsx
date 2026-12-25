import type { ComponentRef, Ref } from "react";
import { StyleSheet, type View } from "react-native";

import { Icon, type IconName } from "./Icon.tsx";
import { Press } from "./Press.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface PillProps {
  /** Shown, or with `iconOnly` read out only, such as "Vorige Woche". */
  readonly label: string;
  readonly onPress: () => void;
  readonly icon?: IconName;
  /** A round button with the glyph alone. */
  readonly iconOnly?: boolean;
  /** The glyph on the canvas without the white, as the arrows beside the week's dates. */
  readonly bare?: boolean;
  readonly disabled?: boolean;
  /** For `useRefocus`. */
  readonly ref?: Ref<ComponentRef<typeof View>>;
}

/**
 * A white pill in the hero's toolbar row, where the web's own chrome puts its buttons: "Neu", the
 * way back, the week arrows. The phones use their native toolbar buttons instead.
 */
export function Pill({
  label,
  onPress,
  icon,
  iconOnly = false,
  bare = false,
  disabled = false,
  ref,
}: PillProps) {
  const { color, elevation } = Theme.useTheme();

  return (
    <Press
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={[
        styles.pill,
        icon === undefined ? styles.text : styles.withIcon,
        iconOnly ? styles.round : null,
        bare ? styles.bare : { backgroundColor: color.surface, boxShadow: elevation.float },
        disabled ? styles.disabled : styles.pressable,
      ]}
    >
      {icon === undefined ? null : (
        <Icon name={icon} color={color.accent} size={bare ? 30 : iconOnly ? 22 : 20} />
      )}
      {iconOnly ? null : (
        <Text variant="subhead" weight="bold" style={{ color: color.accent }}>
          {label}
        </Text>
      )}
    </Press>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.xxs,
    height: 40,
    borderRadius: Tokens.radius.pill,
  },
  text: { paddingHorizontal: Tokens.space.lg },
  withIcon: { paddingLeft: Tokens.space.sm, paddingRight: Tokens.space.md + Tokens.space.xxs },
  round: { width: 40, paddingLeft: 0, paddingRight: 0, justifyContent: "center" },
  bare: { width: 44, height: 44 },
  pressable: { cursor: "pointer" },
  disabled: { opacity: 0.45 },
});

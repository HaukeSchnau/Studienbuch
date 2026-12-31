import { useId } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { Press } from "./Press.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useFocusPastDisabled } from "./useFocusPastDisabled.ts";
import { useHold } from "./useHold.ts";
import type { HoldOptions } from "./useHolding.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

export interface HoldButtonProps extends HoldOptions {
  /** Its name for everybody, such as "Zum Löschen halten", so the voice finds it by what it shows. */
  readonly label: string;
  /** What it shows while it is held with reduced motion, such as "Weiter halten …". */
  readonly holdingLabel: string;
  /** What a press does instead. It stands under the button, and a screen reader says it with it. */
  readonly hint: string;
}

/**
 * A button for what can't be undone, such as deleting the account: held to the end it acts, and any
 * press asks first. So a tap, a key, a screen reader, a switch and the voice can never act at once.
 */
export function HoldButton({ label, holdingLabel, hint, ...options }: HoldButtonProps) {
  const { color } = Theme.useTheme();
  const { busy, waits } = options;
  const disabled = busy || waits;
  const hintId = useId();
  const still = useReducedMotion();
  const ref = useFocusPastDisabled(disabled);
  const { part, holding, handlers } = useHold(options);
  // With reduced motion the bar still says how far it is, but it neither slides nor runs back.
  const filled = busy || !still ? part : holding ? Math.floor(part * steps) / steps : 0;

  return (
    <View style={styles.all}>
      <Press
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        aria-describedby={hintId}
        aria-busy={disabled}
        disabled={disabled}
        {...handlers}
        style={[
          styles.button,
          disabled ? null : styles.pressable,
          { backgroundColor: color.dangerTint },
        ]}
      >
        {/* The bar is cut here, because the button itself reaches past its edge while it is pressed. */}
        <View style={styles.track}>
          <View
            style={[
              styles.bar,
              { backgroundColor: color.examMark },
              { transform: [{ scaleX: filled }] },
            ]}
          />
        </View>
        {disabled ? <ActivityIndicator aria-hidden color={color.danger} /> : null}
        <Text weight="black" style={[styles.label, { color: color.danger }]}>
          {still && holding ? holdingLabel : label}
        </Text>
      </Press>
      <Text nativeID={hintId} variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
        {hint}
      </Text>
    </View>
  );
}

/** How many jumps fill the bar with reduced motion. */
const steps = 8;

const styles = StyleSheet.create({
  all: { gap: Tokens.space.md },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.sm,
    minHeight: 58,
    paddingHorizontal: Tokens.space.xl,
    paddingVertical: Tokens.space.sm,
    borderRadius: Tokens.radius.pill,
    userSelect: "none",
  },
  pressable: { cursor: "pointer" },
  track: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
    borderRadius: Tokens.radius.pill,
    pointerEvents: "none",
  },
  bar: { ...StyleSheet.absoluteFill, opacity: 0.38, transformOrigin: "left" },
  label: { flexShrink: 1, fontSize: 19, lineHeight: 25, textAlign: "center", userSelect: "none" },
});

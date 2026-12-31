import { Press } from "./Press.tsx";
import { ActivityIndicator, StyleSheet } from "react-native";

import { Icon, type IconName } from "./Icon.tsx";
import { steadyPress } from "./steady-press.ts";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useFocusPastDisabled } from "./useFocusPastDisabled.ts";

export interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  /**
   * "filled" is the primary action in green, "quiet" a white pill as on the hero, "outline" a step
   * beside a primary one, "action" the one blue step forward of a sign-in or setup card, "secondary"
   * the white way beside it, "danger" a step that deletes something, such as "Trotzdem abmelden",
   * "note" the one step on a `Note`, "sky" the one on a screen that is green all over.
   */
  readonly kind?:
    | "filled"
    | "quiet"
    | "outline"
    | "action"
    | "secondary"
    | "danger"
    | "note"
    | "sky";
  /** A glyph before the label. */
  readonly icon?: IconName;
  readonly busy?: boolean;
  /** Greyed out and not pressable, as "Speichern" until a form is valid. */
  readonly disabled?: boolean;
  /** What a screen reader says after the label, such as what a disabled button waits for. */
  readonly note?: string | undefined;
  /** As wide as its container. */
  readonly block?: boolean;
  /** A shorter pill, for an action inside a card or panel. Its touch target stays 48 points. */
  readonly small?: boolean;
  /** The one step of a sheet, such as "Eintragen": taller, and pale rather than grey while disabled. */
  readonly large?: boolean;
}

/** A pill button. Its label stays bold, a step above the headline token, so it reads as an action. */
export function Button({
  label,
  onPress,
  kind = "filled",
  icon,
  busy = false,
  disabled = false,
  note,
  block = false,
  small = false,
  large = false,
}: ButtonProps) {
  const { color, elevation } = Theme.useTheme();
  const ref = useFocusPastDisabled(busy);

  // The old web dimmed its blue button rather than greying it, so "Weiter" keeps its colour. A question's
  // red one is disabled only for a moment, and grey would flash.
  const dimmed = disabled && (kind === "action" || kind === "danger" || large);

  const look =
    disabled && !dimmed
      ? {
          background: color.hairline,
          foreground: color.inkSoft,
          shadow: "none",
          edge: "transparent",
        }
      : {
          filled: {
            background: color.accent,
            foreground: color.onAccent,
            shadow: "none",
            edge: "transparent",
          },
          quiet: {
            background: color.surface,
            foreground: color.accent,
            shadow: elevation.float,
            edge: color.cardEdge,
          },
          outline: {
            background: "transparent",
            foreground: color.accent,
            shadow: "none",
            edge: color.accent,
          },
          action: {
            background: color.action,
            foreground: color.onAction,
            shadow: dimmed ? "none" : elevation.float,
            edge: "transparent",
          },
          secondary: {
            background: color.surface,
            foreground: color.ink,
            shadow: elevation.card,
            edge: color.hairline,
          },
          danger: {
            background: color.dangerTint,
            foreground: color.danger,
            shadow: "none",
            edge: "transparent",
          },
          note: {
            background: color.noteInk,
            foreground: color.note,
            shadow: "none",
            edge: "transparent",
          },
          sky: {
            // Both reach 3:1 against the green, which the accent misses in the dark.
            background: color.ink,
            foreground: color.surface,
            shadow: "none",
            edge: "transparent",
          },
        }[kind];

  return (
    <Press
      ref={ref}
      accessibilityRole="button"
      // Said outright, because TalkBack reads nothing but "busy" for a busy button named by its text,
      // and VoiceOver would add the spinner to the name.
      accessibilityLabel={note === undefined ? label : `${label}, ${note}`}
      aria-busy={busy}
      disabled={busy || disabled}
      hitSlop={
        small || kind === "secondary" ? (Tokens.layout.minTarget - smallHeight) / 2 : undefined
      }
      {...steadyPress(onPress, busy || disabled)}
      style={[
        styles.button,
        small ? styles.small : large ? styles.large : null,
        kind === "secondary" ? styles.secondary : null,
        block ? styles.block : null,
        disabled ? null : styles.pressable,
        dimmed ? styles.dimmed : null,
        {
          backgroundColor: look.background,
          borderColor: look.edge,
          boxShadow: look.shadow,
        },
      ]}
    >
      {busy ? (
        <ActivityIndicator aria-hidden color={look.foreground} />
      ) : icon === undefined ? null : (
        <Icon name={icon} color={look.foreground} size={small ? 18 : 20} />
      )}
      <Text
        // At the largest sizes a long word would no longer fit into the button.
        maxFontSizeMultiplier={large ? 1.8 : undefined}
        variant={small ? "subhead" : kind === "action" ? "callout" : "headline"}
        weight={large ? "heavy" : kind === "action" || kind === "secondary" ? "medium" : "bold"}
        style={[
          styles.label,
          kind === "secondary" ? styles.secondaryLabel : null,
          { color: look.foreground },
        ]}
      >
        {label}
      </Text>
    </Press>
  );
}

const smallHeight = 40;

const styles = StyleSheet.create({
  button: {
    minHeight: Tokens.layout.minTarget,
    paddingHorizontal: Tokens.space.xl,
    borderRadius: Tokens.radius.pill,
    borderWidth: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.sm,
  },
  small: { minHeight: smallHeight, paddingHorizontal: Tokens.space.lg, gap: Tokens.space.xs },
  large: { minHeight: 54 },
  dimmed: { opacity: 0.5 },
  // The old web's `lg` size: 40 high, 24 to each side, text-sm. The touch target stays 48.
  secondary: { minHeight: smallHeight, borderWidth: 1, paddingHorizontal: Tokens.space.xl },
  label: { textAlign: "center" },
  secondaryLabel: { fontSize: 14, lineHeight: 20 },
  block: { alignSelf: "stretch" },
  pressable: { cursor: "pointer" },
});

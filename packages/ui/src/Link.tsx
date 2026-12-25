import type { ComponentRef, RefObject } from "react";
import { Press } from "./Press.tsx";
import { StyleSheet, type PressableProps, type View } from "react-native";

import { Icon, type IconName } from "./Icon.tsx";
import { Text, type Variant } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useFocusPastDisabled } from "./useFocusPastDisabled.ts";

declare module "react-native" {
  interface PressableProps {
    /** react-native-web renders a pressable with `href` as an anchor. Native ignores it. */
    readonly href?: string | undefined;
    /** react-native-web's attributes for that anchor, such as `target`. Native ignores them. */
    readonly hrefAttrs?: { readonly target?: string; readonly rel?: string } | undefined;
  }
}

export interface LinkProps extends Omit<PressableProps, "children" | "style"> {
  readonly label: string;
  /**
   * "action" in link blue leads somewhere, "danger" in red removes something, "accent" in green acts
   * on a page's canvas. "noteInk" is for a `Note`. "sky", white and underlined, is for the green, where
   * only 19 points bold is readable, and "paper" for a sheet, whose shade in the dark weakens the blue.
   */
  readonly tone?: "action" | "danger" | "accent" | "noteInk" | "sky" | "paper";
  /** A glyph before the label. */
  readonly icon?: IconName;
  /** While its action runs, such as sending a code again. */
  readonly busy?: boolean;
  /** What takes the keyboard focus on the web when a press leaves the link disabled for a while. */
  readonly beside?: RefObject<ComponentRef<typeof View> | null>;
  /** The size of the text around it, such as "subhead" after "Noch kein Konto?". */
  readonly variant?: Variant;
}

/**
 * A text button, such as "Konto anlegen" under a form or "Hausaufgabe löschen" under a detail. With
 * `href` it is a link, an anchor on the web, as expo-router's `<Link href asChild>` passes it;
 * without, a button. The parent places it.
 */
export function Link({
  label,
  tone = "action",
  icon,
  busy = false,
  variant = "headline",
  disabled,
  beside,
  ...pressable
}: LinkProps) {
  const { color } = Theme.useTheme();
  const ref = useFocusPastDisabled(busy || disabled === true, beside);

  const foreground = tone === "sky" ? "#FFFFFF" : tone === "paper" ? color.paperSoft : color[tone];

  return (
    <Press
      ref={ref}
      role={pressable.href === undefined ? "button" : "link"}
      // Said outright, as in Button.tsx.
      accessibilityLabel={label}
      aria-busy={busy}
      {...pressable}
      disabled={busy || disabled === true}
      style={({ pressed }) => [
        styles.link,
        pressed || busy || disabled === true ? styles.pressed : null,
        disabled === true ? styles.disabled : null,
      ]}
    >
      {icon === undefined ? null : (
        <Icon name={icon} color={foreground} size={Tokens.type[variant].size + 3} />
      )}
      <Text
        variant={tone === "sky" ? "sky" : variant}
        weight={tone === "sky" ? undefined : "bold"}
        style={[
          tone === "sky" || tone === "paper" ? styles.underlined : null,
          { color: foreground },
        ]}
      >
        {label}
      </Text>
    </Press>
  );
}

const styles = StyleSheet.create({
  link: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.xs,
    minHeight: Tokens.layout.minTarget,
    cursor: "pointer",
  },
  // Centred for a label that wraps, as with large text.
  underlined: { flexShrink: 1, textAlign: "center", textDecorationLine: "underline" },
  pressed: { opacity: 0.6 },
  disabled: { cursor: "auto" },
});

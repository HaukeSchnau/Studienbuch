import { StyleSheet, View } from "react-native";

import { Heading } from "./Heading.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import { Press } from "./Press.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface PageBarProps {
  /** The glyphs' colour: the accent on the canvas, white on homework's blue. */
  readonly color: string;
  readonly onBack: () => void;
  /** The page's title on the bar's own line, for a page as low as half a window. */
  readonly title?: string | undefined;
  /** The title's own colour, white on homework's blue. */
  readonly titleColor?: string | undefined;
  /** The page's one thing to do, at the right, such as "Note eintragen". */
  readonly action?: PageAction | undefined;
  /** The word at the right that drops what was entered, once there is something to drop. */
  readonly leave?: PageLeave | undefined;
}

export interface PageLeave {
  readonly label: string;
  readonly onPress: () => void;
}

/** One thing to do on a page, as a glyph beside its title or its way back. */
export interface PageAction {
  readonly label: string;
  readonly icon: IconName;
  readonly onPress: () => void;
}

/**
 * The top of a page above a tab, on every platform: a plain chevron back, and at the right its one
 * thing to do. Its route hides the system's header; the phones' back gestures work as everywhere else.
 * It stands on the content's margin, which the glyphs' targets reach past.
 */
export function PageBar({ color, onBack, title, titleColor, action, leave }: PageBarProps) {
  return (
    <View style={styles.bar}>
      <Glyph label="Zurück" icon="back" color={color} onPress={onBack} />
      {title === undefined ? null : (
        <View style={styles.title}>
          <Heading
            variant="title1"
            weight="black"
            accessibilityRole="header"
            style={titleColor === undefined ? null : { color: titleColor }}
          >
            {title}
          </Heading>
        </View>
      )}
      {action === undefined ? null : <Glyph {...action} color={color} />}
      {leave === undefined ? null : <Leave {...leave} />}
    </View>
  );
}

/** A page's word that drops what was entered, at the right of its bar or of iPadOS's menu. */
export function Leave({ label, onPress }: PageLeave) {
  const { color } = Theme.useTheme();

  return (
    <Press accessibilityRole="button" onPress={onPress} style={styles.leave}>
      <Text variant="subhead" weight="heavy" style={{ color: color.inkSoft }}>
        {label}
      </Text>
    </Press>
  );
}

/** A glyph to press, whose target reaches past what it draws. */
export function Glyph({
  label,
  icon,
  color,
  onPress,
}: PageAction & {
  readonly color: string;
}) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.glyph}
    >
      <Icon name={icon} color={color} size={28} />
    </Press>
  );
}

/** Where the action's glyph stands: its middle from the bar's right edge, and its foot below the top. */
export const actionAt = {
  right: Tokens.layout.margin - Tokens.space.md + Tokens.layout.minTarget / 2,
  bottom: Tokens.layout.minTarget,
};

const styles = StyleSheet.create({
  // The glyphs' drawn edges stand on the margin.
  bar: {
    flexGrow: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    marginHorizontal: -Tokens.space.md,
  },
  title: { flex: 1, justifyContent: "center" },
  leave: {
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  glyph: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
});

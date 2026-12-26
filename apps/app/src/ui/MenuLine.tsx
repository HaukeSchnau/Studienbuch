import { Glyph } from "@stu/ui/PageBar";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { apart, beside, type Fitted } from "./menu-line.ts";
import type { MenuLine as Line } from "./useMenuLine.ts";

export interface MenuTitle extends Fitted {
  /** Where it starts, or the way back before it. */
  readonly left: number;
  readonly title: string;
  /** Read out instead of a shortened `title`. */
  readonly label?: string | undefined;
  readonly words?: string | undefined;
}

export interface MenuLineProps {
  readonly line: Line;
  /** Where the page's own content starts, for a way back whose title stands there. */
  readonly edge?: number;
  /** `menuTitle` */
  readonly title?: MenuTitle | undefined;
  readonly onBack?: (() => void) | undefined;
  /** At the window's right. */
  readonly right?: ReactNode;
  /** The way back's, and the title's unless it is ink. */
  readonly color?: string;
  readonly titleColor?: string;
}

/** A page's title and buttons on the line of iPadOS's menu. They stay as the page scrolls below it. */
export function MenuLine({
  line,
  edge = 0,
  title,
  onBack,
  right,
  color: own,
  titleColor,
}: MenuLineProps) {
  const { color } = Theme.useTheme();

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.line,
        { top: line.top, paddingLeft: title?.left ?? Math.max(line.left, edge) },
      ]}
    >
      <View pointerEvents="box-none" style={styles.left}>
        {onBack === undefined ? null : (
          <View style={styles.back}>
            <Glyph label="Zurück" icon="back" color={own ?? color.accent} onPress={onBack} />
          </View>
        )}
        {title === undefined ? null : (
          <View style={title.subtitle?.under === true ? null : styles.beside}>
            <Text
              variant="title1"
              weight="black"
              numberOfLines={1}
              accessibilityRole="header"
              accessibilityLabel={title.label}
              style={{
                color: titleColor ?? color.ink,
                fontSize: title.size,
                lineHeight: Math.round(title.size * 1.2),
              }}
            >
              {title.title}
            </Text>
            {title.subtitle === undefined ? null : (
              <Text
                variant={title.subtitle.under ? "footnote" : "callout"}
                weight="bold"
                numberOfLines={1}
                style={{ color: color.inkSoft }}
              >
                {title.words}
              </Text>
            )}
          </View>
        )}
      </View>
      {right}
    </View>
  );
}

/**
 * The title as it fits the line, `undefined` where the page has to show it itself. It starts on the
 * page's own `edge` with the way back left of that, or further left where it is too long for that.
 */
export const menuTitle = (
  line: Line,
  {
    title,
    label,
    subtitle,
    back,
    edge,
  }: {
    readonly title: string;
    readonly label?: string | undefined;
    readonly subtitle?: string | undefined;
    /** Whether the way back stands before it. */
    readonly back: boolean;
    readonly edge: number;
  },
): MenuTitle | undefined => {
  const before = back ? chevron : 0;

  for (const left of [Math.max(line.left, edge - before), line.left]) {
    const fitted = beside({ title, subtitle }, line.room(left) - before);

    if (fitted !== undefined) return { ...fitted, left, title, label, words: subtitle };
  }

  return undefined;
};

/** What the way back takes of the line before a title. */
const chevron = Tokens.layout.minTarget - Tokens.space.md;

const styles = StyleSheet.create({
  line: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    // The glyphs' drawn edges stand on the margin.
    paddingRight: Tokens.layout.margin - Tokens.space.md,
  },
  left: { flexDirection: "row", alignItems: "center" },
  back: { marginLeft: -Tokens.space.md },
  beside: { flexDirection: "row", alignItems: "baseline", gap: apart },
});

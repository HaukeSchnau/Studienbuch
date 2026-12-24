import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useLargeFont } from "./useLargeText.ts";

export interface PageHeaderProps {
  readonly title: string;
  /**
   * The title names Meine Woche's dates: smaller, with a quieter line under it, and the grid below
   * reaches a little past the margin, because its columns need the room.
   */
  readonly dates?: boolean | undefined;
  readonly subtitle?: string | undefined;
  /** Under the subtitle, such as the sync status. */
  readonly status?: ReactNode;
  /** At the right of the title, such as a subject's sticker or the week's arrows. */
  readonly aside?: ReactNode;
  /** At the left of the title, such as the student's initials on Profil. */
  readonly leading?: ReactNode;
  /** Our own way back above the title. iOS has its native header for it. */
  readonly back?: ReactNode;
  /** The space above it all: the status bar and the native toolbar row. */
  readonly top: number;
  /** The content column's widest, `Tokens.layout.contentMaxWidth` unless a screen needs more. */
  readonly maxWidth?: number | undefined;
  readonly children?: ReactNode;
}

/**
 * The header of every screen but the Übersicht, whose wave is `Hero`: the title on the canvas, and
 * the screen's content below it on the same margin.
 */
export function PageHeader({
  title,
  dates = false,
  subtitle,
  status,
  aside,
  leading,
  back,
  top,
  maxWidth = Tokens.layout.contentMaxWidth,
  children,
}: PageHeaderProps) {
  const { color } = Theme.useTheme();
  const large = useLargeFont();

  return (
    <View style={[styles.column, { maxWidth, paddingTop: top }]}>
      {back === undefined ? null : <View style={styles.back}>{back}</View>}
      <View style={[styles.heading, large && leading !== undefined ? styles.above : null]}>
        {leading}
        <View style={large && leading !== undefined ? null : styles.text}>
          <Text variant={dates ? "dates" : "screen"} accessibilityRole="header">
            {title}
          </Text>
          {subtitle === undefined ? null : (
            <Text
              variant={dates ? "subhead" : "headline"}
              weight="bold"
              style={{ color: color.inkSoft }}
            >
              {subtitle}
            </Text>
          )}
          {status}
        </View>
        {aside}
      </View>
      <View style={[styles.content, dates ? styles.grid : null]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { width: "100%", alignSelf: "center", paddingHorizontal: Tokens.layout.margin },
  back: { flexDirection: "row", marginBottom: Tokens.space.sm },
  heading: { flexDirection: "row", alignItems: "center", gap: Tokens.space.lg },
  // At large text a word of the title needs the whole width, so the art stands above it.
  above: { flexDirection: "column", alignItems: "flex-start", gap: Tokens.space.sm },
  text: { flex: 1 },
  content: { marginTop: Tokens.space.lg, gap: Tokens.space.lg },
  grid: { marginHorizontal: Tokens.layout.gutter - Tokens.layout.margin },
});

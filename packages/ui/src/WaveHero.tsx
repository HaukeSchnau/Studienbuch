import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Heading } from "./Heading.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { Underline } from "./Underline.tsx";
import { Veil } from "./Veil.tsx";
import { useLastLine } from "./useLastLine.ts";
import { useLayout } from "./useLayout.ts";

export interface WaveHeroProps {
  readonly title: string;
  /** The title is the page's heading for screen readers only, and `aside` stays out. */
  readonly unseen?: boolean;
  /** On a tablet and a wide page: their wider margins. */
  readonly wide?: boolean;
  /** Under the title, such as the sync status. */
  readonly status?: ReactNode;
  /** At the right of the title, such as the way to Profil. */
  readonly aside?: ReactNode;
  /** The space above the title: the status bar. */
  readonly top: number;
  /**
   * The greeting stands `by` points above the page's content, on the line of iPadOS's menu: `left` from
   * the edge, and as small as its `room` there needs.
   */
  readonly above?:
    | {
        readonly by: number;
        readonly left: number;
        readonly room: number;
        readonly size: number;
      }
    | undefined;
  /** Reports how far down the colour reaches, so a screen can tell when the status bar has left it. */
  readonly onColourEnd?: ((y: number) => void) | undefined;
  /** What stands in the green and paints its own ground at the bottom, as `Trail` does. */
  readonly wave: ReactNode;
  /** Behind everything on the green, such as snow. */
  readonly sky?: ReactNode;
  /** Follows on the canvas, in the content column. */
  readonly children?: ReactNode;
}

/** The Übersicht's green top: the greeting, and the day on its wave. */
export function WaveHero({
  title,
  unseen = false,
  wide = false,
  status,
  aside,
  top,
  above,
  onColourEnd,
  wave,
  sky,
  children,
}: WaveHeroProps) {
  const { color } = Theme.useTheme();
  const words = useLastLine();
  const line = useLayout();
  const margin = { paddingHorizontal: wide ? Tokens.layout.wideMargin : Tokens.layout.margin };

  return (
    <View>
      <View
        style={{ backgroundColor: color.hero, paddingTop: above === undefined ? top : 0 }}
        onLayout={(event) => onColourEnd?.(event.nativeEvent.layout.height - ground)}
      >
        {sky}
        {unseen ? (
          <Text accessibilityRole="header" style={styles.unseen}>
            {title}
          </Text>
        ) : (
          <View
            style={[
              styles.heading,
              margin,
              above && { marginTop: -above.by, paddingLeft: above.left },
            ]}
          >
            {sky === undefined ? null : <Veil />}
            <View onLayout={line.onLayout} style={styles.title}>
              <View {...words.container} style={styles.words}>
                <Heading
                  {...words.text}
                  variant="greeting"
                  room={above?.room ?? line.layout?.width}
                  accessibilityRole="header"
                  style={[styles.onHero, above && { fontSize: above.size }]}
                >
                  {title}
                </Heading>
                {words.line === undefined ? null : (
                  <Underline
                    line={{ ...words.line, height: words.line.height + drop }}
                    color={color.heroUnderline}
                    delay={240}
                    duration={560}
                  />
                )}
              </View>
            </View>
            {aside}
          </View>
        )}
        {status === undefined ? null : (
          <View style={margin}>
            {sky === undefined ? null : <Veil />}
            {status}
          </View>
        )}
        {wave}
      </View>
      {children === null ? null : <View style={styles.content}>{children}</View>}
    </View>
  );
}

/** How much further under the greeting its line runs than under a title of the old hero. */
const drop = 7;

/** About how much of the wave's own height is canvas, below its line. */
const ground = 100;

const styles = StyleSheet.create({
  unseen: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0.01 },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.lg,
    minHeight: Tokens.layout.minTarget + Tokens.space.sm,
    paddingBottom: Tokens.space.sm,
  },
  // As wide as its line, so the greeting knows its room.
  title: { flex: 1 },
  // As wide as its words, for the line under them.
  words: { alignSelf: "flex-start" },
  onHero: { color: "#FFFFFF" },
  content: {
    paddingHorizontal: Tokens.layout.margin,
    paddingTop: Tokens.space.lg,
    gap: Tokens.space.lg,
  },
});

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Glide } from "./Glide.tsx";
import { Heading } from "./Heading.tsx";
import { LinePill, type LinePillProps, linePillWidth } from "./LinePill.tsx";
import { Text } from "./Text.tsx";
import { TextWidth } from "./TextWidth.ts";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useLargeFont } from "./useLargeText.ts";

declare module "react-native" {
  // What React Native for the web passes on to the browser.
  interface ViewProps {
    readonly inert?: boolean;
  }
}

export interface PageHeaderProps {
  /** Empty only until the page has read what it is called. */
  readonly title: string;
  /** `back` shows the title on its own line (`PageBar`), so it isn't here as well. */
  readonly titled?: boolean | undefined;
  /**
   * The title names Meine Woche's dates: smaller, on one line in `room` points where the text is
   * `fontScale` times its size, with a quieter line under it, or beside it on a `wide` screen. The
   * grid below reaches a little past the margin, because its columns need the room.
   */
  readonly dates?:
    | { readonly room: number; readonly fontScale?: number; readonly wide?: boolean }
    | undefined;
  /** The content takes the rest of the parent's height, from one edge of the screen to the other. */
  readonly fill?: boolean | undefined;
  readonly subtitle?: string | undefined;
  /**
   * A button behind the subtitle, such as "Heute" behind the week's name. It springs in when `shown`
   * turns true, and out again. The subtitle leaves its room free all the time, so nothing else moves.
   */
  readonly action?: HeaderAction | undefined;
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

export interface HeaderAction extends LinePillProps {
  readonly shown: boolean;
}

/**
 * The header of every screen but the Übersicht, whose wave is `Hero`: the title on the canvas, and
 * the screen's content below it on the same margin.
 */
export function PageHeader({
  title,
  titled = false,
  dates,
  fill = false,
  subtitle,
  action,
  status,
  aside,
  leading,
  back,
  top,
  maxWidth = Tokens.layout.contentMaxWidth,
  children,
}: PageHeaderProps) {
  const { color } = Theme.useTheme();
  const above = useLargeFont() && leading !== undefined;

  const besideAction =
    dates === undefined || action === undefined || subtitle === undefined
      ? undefined
      : besideSize(subtitle, action.label, dates);

  return (
    <View style={[styles.column, fill ? styles.grow : null, { maxWidth, paddingTop: top }]}>
      {back === undefined ? null : <View style={styles.back}>{back}</View>}
      {titled || title === "" ? (
        status
      ) : (
        <View
          style={[
            styles.heading,
            dates === undefined ? null : styles.close,
            above ? styles.above : null,
          ]}
        >
          {leading}
          <View
            style={[above ? styles.wide : styles.text, dates?.wide === true ? styles.beside : null]}
          >
            {dates === undefined ? (
              <Heading variant="screen" accessibilityRole="header">
                {title}
              </Heading>
            ) : (
              <Text variant="dates" accessibilityRole="header" style={datesType(title, dates)}>
                {title}
              </Text>
            )}
            {subtitle === undefined ? null : (
              <View style={[styles.line, besideAction === undefined ? styles.wrap : null]}>
                <Text
                  variant={dates === undefined ? "headline" : "subhead"}
                  weight="bold"
                  style={[
                    { color: color.inkSoft },
                    besideAction === undefined ? null : { fontSize: besideAction },
                  ]}
                >
                  {subtitle}
                </Text>
                {/* On a line of its own, it takes that line only while it's shown. */}
                {action === undefined || (besideAction === undefined && !action.shown) ? null : (
                  <View
                    // A view of its own, so hiding it from screen readers builds nothing anew.
                    collapsable={false}
                    aria-hidden={!action.shown}
                    inert={!action.shown}
                    pointerEvents={action.shown ? "box-none" : "none"}
                    style={besideAction === undefined ? null : styles.inLine}
                  >
                    <Glide spring="tab" scale={action.shown ? 1 : 0}>
                      <LinePill
                        label={action.label}
                        focusable={action.shown}
                        onPress={action.onPress}
                      />
                    </Glide>
                  </View>
                )}
              </View>
            )}
            {status}
          </View>
          {aside}
        </View>
      )}
      <View
        style={[
          styles.content,
          fill ? [styles.grow, styles.full] : dates === undefined ? null : styles.grid,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

type Dates = NonNullable<PageHeaderProps["dates"]>;

const datesType = (title: string, { room, fontScale = 1, wide = false }: Dates) => {
  const { size, line } = wide ? { size: 29, line: 36 } : Tokens.type.dates;
  const frame = { size, room: room / fontScale };
  const fitted = TextWidth.fit({ texts: [title] }, "900", frame).size;

  return {
    // At large text sizes, two lines keep the dates larger than the week's name under them.
    fontSize:
      fitted < Tokens.type.footnote.size
        ? TextWidth.wrap(title, "900", { ...frame, most: 2 }).size
        : fitted,
    lineHeight: line,
  };
};

// The size at which the week's name shares its line with the button. `undefined` where even the
// smallest doesn't, as at large text sizes: it keeps its size, and the button wraps under it.
const besideSize = (name: string, action: string, { room, fontScale = 1 }: Dates) => {
  const left = room - linePillWidth(action, fontScale) - Tokens.space.sm;

  return TextWidth.fitting([name], "700", {
    size: Tokens.type.subhead.size,
    room: left / fontScale,
  })?.size;
};

const styles = StyleSheet.create({
  column: { width: "100%", alignSelf: "center", paddingHorizontal: Tokens.layout.margin },
  back: { flexDirection: "row", marginBottom: Tokens.space.sm },
  heading: { flexDirection: "row", alignItems: "center", gap: Tokens.space.lg },
  close: { gap: Tokens.space.xs },
  // At large text a word of the title needs the whole width, so the art stands above it.
  above: { flexDirection: "column", alignItems: "flex-start", gap: Tokens.space.sm },
  text: { flex: 1 },
  // As wide as the line, which the title measures: as wide as its words, it would shrink them again.
  wide: { alignSelf: "stretch" },
  beside: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: Tokens.space.lg,
  },
  line: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  // Not beside `inLine`: React Native ignores its margins as it centres a row that may wrap.
  wrap: { flexWrap: "wrap" },
  // The button's 44 points don't make the line higher.
  inLine: { marginTop: -Tokens.space.lg - Tokens.space.xs, marginBottom: -Tokens.space.xs },
  content: { marginTop: Tokens.space.lg, gap: Tokens.space.lg },
  grid: { marginHorizontal: Tokens.layout.gutter - Tokens.layout.margin },
  grow: { flexGrow: 1 },
  full: { marginTop: Tokens.space.xs, marginHorizontal: -Tokens.layout.margin },
});

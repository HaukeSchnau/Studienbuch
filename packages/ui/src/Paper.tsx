import type { ReactNode } from "react";
import {
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "react-native";

import { OnPaper } from "./OnPaper.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useLayout } from "./useLayout.ts";

export interface PaperProps {
  /** Lines to write on, as a slip has, the squares of an exam's sheet, or a blank sheet. */
  readonly pattern?: "none" | "ruled" | "squared";
  /** Degrees it lies turned by, so two sheets above each other don't look printed. */
  readonly tilt?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/** From one line to the next. Text written on the lines takes it as its `lineHeight`. */
export const ruledLine = 24;

/** From the sheet's top to its first line's text, with `ruledLine` above the line itself. */
const head = Tokens.space.md + Tokens.space.xxs;

const square = 14;

/**
 * Lines to write on, `line` points from one to the next, for a sheet or the part of one below its head.
 * They are counted from `top`, so the first stands at the end of the line that starts there.
 */
export const rules = (color: string, line: number, top: number): ViewStyle => ({
  backgroundImage: `linear-gradient(transparent ${String(line - 1)}px, ${color} ${String(line - 1)}px)`,
  backgroundSize: `100% ${String(line)}px`,
  backgroundPosition: `0px ${String(top)}px`,
});

/**
 * A sheet of paper lying on the canvas. It and everything on it stay light in both colour schemes
 * (`OnPaper`). What is written on it may take the `paper…` colours, which fit the sheet's own shade in
 * the dark. The blank sheet is white in both.
 */
export function Paper({ pattern = "none", tilt = 0, style, children }: PaperProps) {
  const { color } = Theme.useTheme();
  const { fontScale } = useWindowDimensions();
  const written = useLayout();
  // Android lets a line grow less than the reader's setting says, by a curve only the phone knows.
  const measures = pattern === "ruled" && Platform.OS === "android" && fontScale !== 1;
  const line = measures ? written.layout?.height : ruledLine * fontScale;

  const looks: Record<NonNullable<PaperProps["pattern"]>, StyleProp<ViewStyle>> = {
    none: styles.blank,
    ruled: [
      styles.sheet,
      styles.slip,
      { backgroundColor: color.paper },
      // The lines keep pace with the text, which the phones scale. None come before their distance does.
      line === undefined ? null : rules(color.paperRule, line, head),
    ],
    squared: [
      styles.sheet,
      styles.exam,
      {
        backgroundColor: color.paper,
        backgroundImage: `linear-gradient(${color.paperRule} 1px, transparent 1px), linear-gradient(90deg, ${color.paperRule} 1px, transparent 1px)`,
        backgroundSize: `${String(square)}px ${String(square)}px`,
      },
    ],
  };

  return (
    <OnPaper
      style={[
        looks[pattern],
        // Even a turn of nothing stacks the sheet on its own in the browser.
        tilt === 0 ? null : { transform: [{ rotate: `${String(tilt)}deg` }] },
        style,
      ]}
    >
      {measures ? (
        <View onLayout={written.onLayout} style={styles.measure}>
          <Lines count={1} />
        </View>
      ) : null}
      {children}
    </OnPaper>
  );
}

/** Text without a look, as high as `count` lines of what is written on ruled paper. */
function Lines({ count }: { readonly count: number }) {
  return (
    <Text aria-hidden style={styles.lines}>
      {Array.from({ length: count }, () => "0").join("\n")}
    </Text>
  );
}

export interface PaperLinesProps extends Omit<ViewProps, "style"> {
  /** How many lines of the paper it takes. */
  readonly count: number;
}

/**
 * What isn't text on ruled paper, such as a row of stickers, in the room of `count` lines, so the text
 * below stands on its rules. It takes no notice of large text, except on Android.
 */
export function PaperLines({ count, children, ...props }: PaperLinesProps) {
  return Platform.OS === "android" ? (
    <View {...props}>
      <Lines count={Math.ceil(count)} />
      <View style={StyleSheet.absoluteFill}>{children}</View>
    </View>
  ) : (
    <View {...props} style={{ height: count * ruledLine }}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    paddingLeft: Tokens.space.xl,
    paddingRight: Tokens.layout.margin,
    boxShadow: "0 1px 0 rgba(32, 55, 85, 0.08), 0 8px 18px -8px rgba(32, 55, 85, 0.28)",
  },
  measure: { position: "absolute", left: 0, top: 0 },
  lines: { lineHeight: ruledLine, opacity: 0 },
  // A torn-off slip, and a sheet with one round corner.
  slip: {
    paddingTop: head,
    paddingBottom: Tokens.space.md,
    borderRadius: 4,
    borderBottomRightRadius: 14,
  },
  exam: {
    paddingVertical: Tokens.space.lg + Tokens.space.xxs,
    borderRadius: 4,
    borderTopRightRadius: 22,
  },
  blank: {
    backgroundColor: "#FFFFFF",
    borderRadius: 4,
    borderBottomRightRadius: 18,
    paddingHorizontal: Tokens.space.lg + Tokens.space.xs,
    paddingTop: Tokens.space.lg,
    paddingBottom: Tokens.space.lg + Tokens.space.xs,
    boxShadow: "0 18px 30px -14px rgba(10, 40, 10, 0.5)",
  },
});

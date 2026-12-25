import type { ReactNode } from "react";
import {
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface PaperProps {
  /** Lines to write on, as a slip has, or the squares of an exam's sheet. */
  readonly pattern: "ruled" | "squared";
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
 * A sheet of paper lying on the canvas. It is light in both colour schemes, so what is written on it
 * takes the `paper…` colours instead of `ink`.
 */
export function Paper({ pattern, tilt = 0, style, children }: PaperProps) {
  const { color } = Theme.useTheme();
  // The lines keep pace with the text, which the phones scale.
  const { fontScale } = useWindowDimensions();
  const line = ruledLine * fontScale;

  const lines: ViewStyle =
    pattern === "ruled"
      ? {
          backgroundImage: `linear-gradient(transparent ${String(line - 1)}px, ${color.paperRule} ${String(line - 1)}px)`,
          backgroundSize: `100% ${String(line)}px`,
          backgroundPosition: `0px ${String(head)}px`,
        }
      : {
          backgroundImage: `linear-gradient(${color.paperRule} 1px, transparent 1px), linear-gradient(90deg, ${color.paperRule} 1px, transparent 1px)`,
          backgroundSize: `${String(square)}px ${String(square)}px`,
        };

  return (
    <View
      style={[
        styles.sheet,
        pattern === "ruled" ? styles.slip : styles.exam,
        lines,
        { backgroundColor: color.paper, transform: [{ rotate: `${String(tilt)}deg` }] },
        style,
      ]}
    >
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
});

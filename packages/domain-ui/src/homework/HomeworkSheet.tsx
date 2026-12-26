import { Frame } from "@stu/ui/Frame";
import { Arrive } from "@stu/ui/Arrive";
import { Paper, rules } from "@stu/ui/Paper";
import { StruckText, type StruckTextProps } from "@stu/ui/StruckText";
import { Text } from "@stu/ui/Text";
import { TextWidth } from "@stu/ui/TextWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import { useLayout } from "@stu/ui/useLayout";
import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

export interface HomeworkSheetProps {
  /** Above the lines, such as the subject and the date. */
  readonly head?: ReactNode;
  /** How high the sheet is at least, in points. */
  readonly height?: number;
  /** How far it lies turned, from 1 down to nothing (`useLean`). */
  readonly lean?: number;
  /** On the lines. Each text is a whole number of them high (`useSheetLines`). */
  readonly children: ReactNode;
}

/** The ruled sheet one homework stands on. */
export function HomeworkSheet({ head, height = shortest, lean = 1, children }: HomeworkSheetProps) {
  const { color } = Theme.useTheme();
  const { line, scale, inside } = useSheetLines();
  const room = { paddingLeft: margin + inside.left, paddingRight: inside.right };
  // The rule lies closer under the letters than their line's own end.
  const from = top - Math.round(under * scale);

  return (
    <Paper
      tilt={-turned * lean}
      style={[styles.sheet, { minHeight: height, backgroundColor: color.paper }]}
    >
      {head === undefined ? null : <View style={[styles.head, room]}>{head}</View>}
      <View
        style={[
          styles.lines,
          room,
          head === undefined ? styles.first : null,
          rules(color.paperRule, line, head === undefined ? from + Tokens.space.lg : from),
        ]}
      >
        {children}
      </View>
      <View style={styles.margin} />
    </Paper>
  );
}

/**
 * How far a sheet leans whose view takes `onLayout`: the longer it is, the less, or a long one would run
 * off the screen's sides.
 */
export function useLean() {
  const { layout, onLayout } = useLayout();

  return { lean: Math.min(1, shortest / (layout?.height ?? shortest)), onLayout };
}

/** Puts the sheet down on the page once, as it opens. */
export function LaidDown({ children }: { readonly children: ReactNode }) {
  return (
    <Arrive from="laid" duration={460} style={styles.laid}>
      {children}
    </Arrive>
  );
}

/**
 * The sheet's largest words, a size smaller where they would fill more than four lines. A pen strikes
 * them through once the homework is done.
 */
export function SheetTitle({
  struck = false,
  pen = "transparent",
  children,
}: Partial<Pick<StruckTextProps, "struck" | "pen">> & { readonly children: string }) {
  const { color } = Theme.useTheme();
  const { line, scale, title, room } = useSheetLines();

  // A line may also end after a hyphen, where `wrap` sees no place to break.
  const fits =
    TextWidth.wrap(children.replace(/-(?=\S)/gu, "- "), "900", { size: title, room, most: 4 })
      .size === title;

  const size = fits ? title : Math.max(usual * scale, title * 0.79);

  return (
    <StruckText
      struck={struck}
      pen={pen}
      thickness={4}
      accessibilityRole="header"
      weight={fits ? "black" : "heavy"}
      allowFontScaling={false}
      android_hyphenationFrequency="none"
      style={[
        styles.title,
        {
          fontSize: wordsWhole(children, "900", { size, least, room }),
          lineHeight: line,
          color: struck ? color.paperSoft : color.paperInk,
        },
      ]}
    >
      {children}
    </StruckText>
  );
}

/** Words on the sheet, on its lines unless they give their own `height`. */
export function SheetText({
  size = usual,
  height,
  beside = 0,
  heavy = false,
  color,
  children,
}: {
  readonly size?: number;
  /** A line's height in the sheet's head. On the rules it is one of theirs. */
  readonly height?: number;
  /** Points that something beside the text takes, such as the sticker. */
  readonly beside?: number;
  readonly heavy?: boolean;
  readonly color: string;
  readonly children: string;
}) {
  const { line, scale, room } = useSheetLines();

  return (
    <Text
      weight={heavy ? "black" : "bold"}
      allowFontScaling={false}
      android_hyphenationFrequency="none"
      style={{
        fontSize: wordsWhole(children, heavy ? "900" : "700", {
          size: size * scale,
          least: height === undefined ? least : 13,
          room: room - beside,
        }),
        lineHeight: height === undefined ? line : height * scale,
        color,
      }}
    >
      {children}
    </Text>
  );
}

/**
 * The size at which a text keeps its words whole, because the phones break one that is too wide at any
 * letter: `size`, or down to `least` where a word needs it. A word too wide even then, such as an
 * address, breaks and shrinks nothing.
 */
const wordsWhole = (
  text: string,
  weight: TextWidth.Weight,
  { size, least, room }: { readonly size: number; readonly least: number; readonly room: number },
) => {
  const smallest = Math.min(size, Math.max(size * 0.6, least));

  const widths = text
    .split(/\s+|(?<=-)/u)
    .map((word) => TextWidth.width(word, weight))
    .filter((width) => width > 0 && width * smallest <= room);

  return Math.min(size, ...widths.map((width) => room / width));
};

/**
 * The sheet's measure at the reader's text size: from one line to the next, the text's scale and the
 * title's size, which grows until the text has caught up. Texts scale themselves, because the phones
 * scale a font and its line by different curves, and the words would leave their lines. They split no
 * word either, which only Android would do: `wordsWhole` makes it fit.
 */
export function useSheetLines() {
  const { fontScale: scale } = useWindowDimensions();
  const { width } = Frame.useFrame();
  const large = useLargeFont();
  const line = Math.round((large ? 26 : 32) * scale);

  // Beside the margin's rule and at the sheet's right. Large words need the room more.
  const inside = large
    ? { left: Tokens.space.sm, right: Tokens.space.md }
    : { left: Tokens.space.lg, right: Tokens.layout.margin };

  const sheet = Math.min(width - 2 * Tokens.layout.margin, sheetWidth);

  const title = Math.max(usual * scale, Math.min(29 * scale, 40, line * 0.91));

  return {
    line,
    scale,
    title,
    inside,
    room: (sheet - margin - inside.left - inside.right) * reserve,
  };
}

/** From the lines' top to the first words on them. */
const top = Tokens.space.sm;

/** From the sheet's left to the red rule of its margin. */
const margin = Tokens.space.xl + Tokens.space.xxs;

/** Points a sheet is wide at most, as on a tablet. */
export const sheetWidth = 560;

const under = 4;

/** The size of the words on the lines, at the usual text size. */
const usual = 18;

/** Android rounds a font up to a whole pixel, and a word that filled its line would then break. */
const reserve = 0.96;

/** Below this no long word makes them smaller. It breaks. */
const least = 16;

/** Degrees a short sheet lies turned by. */
const turned = 0.8;

const corner = 20;

/** Points a sheet is high unless it says otherwise. */
const shortest = 408;

const styles = StyleSheet.create({
  laid: { transformOrigin: "top" },
  sheet: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    borderBottomRightRadius: corner,
    boxShadow: "0 20px 34px -16px rgba(8, 24, 52, 0.6)",
  },
  head: {
    paddingTop: Tokens.space.lg + Tokens.space.xs,
  },
  lines: {
    flexGrow: 1,
    paddingTop: top,
    paddingBottom: Tokens.space.lg,
    borderBottomRightRadius: corner,
  },
  // A sheet without a head keeps its first words off the edge.
  first: { paddingTop: top + Tokens.space.lg },
  margin: {
    position: "absolute",
    left: margin,
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: "#F3B8BB",
  },
  title: { letterSpacing: -0.5 },
});

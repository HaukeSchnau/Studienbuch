import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

/** One large number on the canvas, with what it is under it. */
export interface Figure {
  readonly label: string;
  /** Such as "10,9", or none yet. */
  readonly value: Option.Option<{ readonly text: string; readonly approx: boolean }>;
  /** A quieter line under the label, such as "aus 7 von 8 Kursen". */
  readonly detail?: string | undefined;
  /** "accent" for the number the screen is about, "warning" for an Abitur that would fail. */
  readonly tone?: "accent" | "ink" | "warning";
}

export interface FiguresProps {
  readonly figures: ReadonlyArray<Figure>;
  /** Three across a phone rather than two. */
  readonly small?: boolean;
}

/** Large numbers side by side on the canvas, an estimate with its ≈ (D147). */
export function Figures({ figures, small = false }: FiguresProps) {
  const large = useLargeText();

  return (
    <View style={[styles.row, small ? styles.spread : null, large ? styles.stacked : null]}>
      {figures.map((figure, index) => (
        // Of two, the first keeps its line and the second's longer label wraps. Of three, the first has
        // the longer one, such as "Zwischenstand vom 16.12.2026".
        <View
          key={figure.label}
          style={!large && (index === 0) !== small ? styles.keeps : styles.shrinks}
        >
          <One figure={figure} small={small} />
        </View>
      ))}
    </View>
  );
}

function One({ figure, small }: { readonly figure: Figure; readonly small: boolean }) {
  const { color } = Theme.useTheme();
  const { label, value, detail, tone = "ink" } = figure;
  const paint = Option.isNone(value) && tone !== "warning" ? color.inkSoft : color[tone];

  const spoken = Option.match(value, {
    // Where the Abitur would fail, the label is the whole sentence.
    onNone: () => (tone === "warning" ? label : `${label}: noch nichts`),
    onSome: ({ text, approx }) => `${label}: ${approx ? `ungefähr ${text}` : text}`,
  });

  return (
    <View accessible accessibilityLabel={detail === undefined ? spoken : `${spoken}, ${detail}`}>
      {/* Beside each other, not one in the other: iOS cuts a line to its first sign's height, and the
          browser stretches it, so the labels below would no longer share a line. */}
      <View style={styles.line}>
        {Option.exists(value, ({ approx }) => approx) ? (
          <Text variant="figure" weight="black" style={[styles.approx, { color: paint }]}>
            ≈
          </Text>
        ) : null}
        <Text
          variant="figure"
          weight="black"
          style={[styles.number, small ? styles.smaller : null, { color: paint }]}
        >
          {Option.match(value, { onNone: () => "–", onSome: ({ text }) => text })}
        </Text>
      </View>
      <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
        {label}
      </Text>
      {detail === undefined ? null : (
        <Text variant="footnote" weight="bold" style={{ color: color.inkSoft }}>
          {detail}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", columnGap: Tokens.space.xl + Tokens.space.sm },
  // Closer, three labels side by side read as one sentence.
  spread: { justifyContent: "space-between", columnGap: Tokens.space.xl },
  stacked: {
    flexWrap: "wrap",
    justifyContent: "flex-start",
    columnGap: Tokens.space.md,
    rowGap: Tokens.space.md,
  },
  keeps: { flexShrink: 0 },
  shrinks: { flexShrink: 1 },
  number: { fontSize: 46, lineHeight: 58, letterSpacing: -1.4, fontVariant: ["tabular-nums"] },
  smaller: { fontSize: 41, lineHeight: 52 },
  line: { flexDirection: "row", alignItems: "baseline", gap: Tokens.space.xs },
  approx: { fontSize: 28 },
});

import { GradeRules } from "@stu/core";
import { Frame } from "@stu/ui/Frame";
import { Checkable } from "@stu/ui/Checkable";
import { Dial } from "@stu/ui/Dial";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import type { Graded } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";

export interface GradeDialProps {
  readonly scale: Graded;
  /** The value entered so far, or `null`, which shows the number the dial rests on, faint. */
  readonly value: number | null;
  /** Whether the grade may be a half, which "+½" adds (D84). */
  readonly halves: boolean;
  readonly onChange: (value: number) => void;
  /** On the phones, for each number the dial passes, and for a half. */
  readonly onTick: () => void;
}

/** Where the dial stands until the student turns it, in the middle of what is usual. */
const rests: Record<Graded, number> = { Points: 10, Marks: 3 };

/** A grade as one large number, with the school mark beside its points, and the dial that turns it. */
export function GradeDial({ scale, value, halves, onChange, onTick }: GradeDialProps) {
  const { color } = Theme.useTheme();
  const whole = value === null ? null : Math.floor(value);
  const half = value !== null && value !== whole;
  // Beside the number, the word would run out of the sheet at large text.
  const large = useLargeFont();
  const takesHalf = halves && whole !== null && GradeRules.accepts(scale, "Oral", whole + 0.5);

  return (
    <View>
      <View style={styles.value}>
        <Value scale={scale} value={value} beside={halves && !large} />
        {halves ? (
          <Checkable
            kind="checkbox"
            checked={half}
            disabled={!half && !takesHalf}
            label="Ein halber Punkt mehr"
            onPress={() => {
              onTick();

              if (whole !== null) onChange(half ? whole : whole + 0.5);
            }}
            style={() => [
              styles.half,
              large ? styles.below : styles.right,
              { backgroundColor: half ? color.chosen : color.sheetField },
            ]}
          >
            <Text variant="headline" weight="black" style={half ? styles.white : null}>
              +½
            </Text>
          </Checkable>
        ) : null}
      </View>
      <View style={styles.dial}>
        <Dial
          label={scale === "Points" ? "Punkte" : "Note"}
          values={GradeText.steps(scale)}
          value={whole}
          rest={rests[scale]}
          spoken={(step) => GradeText.said(scale, half ? step + 0.5 : step)}
          onChange={(step) =>
            onChange(
              halves && half && GradeRules.accepts(scale, "Oral", step + 0.5) ? step + 0.5 : step,
            )
          }
          onTick={onTick}
        />
      </View>
    </View>
  );
}

/** The one large number, with the points' mark beside it. The dial below says both. */
function Value({
  scale,
  value,
  beside,
}: {
  readonly scale: Graded;
  readonly value: number | null;
  /** "+½" stands at its right. */
  readonly beside: boolean;
}) {
  const { color } = Theme.useTheme();
  const narrow = Frame.useFrame().width < Tokens.layout.phoneWidth;
  const large = useLargeFont();

  const shown = value ?? rests[scale];

  // The empty line keeps the place of the mark that comes with a number.
  const mark =
    value === null
      ? " "
      : Option.getOrUndefined(Option.map(GradeText.mark(value), (each) => `Note ${each}`));

  return (
    <View
      aria-hidden
      style={[styles.number, beside ? styles.beside : null, large ? styles.stacked : null]}
    >
      <Text
        variant="figure"
        weight="black"
        maxFontSizeMultiplier={1.2}
        style={[
          styles.digits,
          narrow ? styles.narrow : null,
          large ? styles.loose : null,
          // As faint as the numbers at the dial's ends, or it would look chosen.
          { color: value === null ? color.inkSoft : color.ink },
          value === null ? styles.faint : null,
        ]}
      >
        {GradeText.value(shown)}
      </Text>
      <View style={large ? styles.centred : null}>
        <Text variant="headline" weight="bold" style={{ color: color.inkSoft }}>
          {scale === "Marks" ? "Note" : shown === 1 ? "Punkt" : "Punkte"}
        </Text>
        {scale === "Marks" || mark === undefined ? null : (
          <Text variant="headline" weight="heavy">
            {mark}
          </Text>
        )}
      </View>
    </View>
  );
}

/** The "+½" at the right of the number. */
const halfWidth = 52;

const styles = StyleSheet.create({
  value: { minHeight: 112, justifyContent: "center" },
  number: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: Tokens.space.md,
  },
  // At large text the words stand under the number.
  stacked: { flexDirection: "column", gap: 0 },
  faint: { opacity: 0.25 },
  centred: { alignItems: "center" },
  beside: { marginRight: halfWidth + Tokens.space.sm },
  digits: { fontSize: 92, lineHeight: 112, letterSpacing: -4, fontVariant: ["tabular-nums"] },
  // As in `DialNumber`, or Android leaves a gap of the text's full scale around it.
  loose: { lineHeight: undefined },
  narrow: { fontSize: 64, lineHeight: 80 },
  half: {
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  right: { position: "absolute", right: 0, width: halfWidth },
  below: { alignSelf: "center", paddingHorizontal: Tokens.space.lg },
  white: { color: "#FFFFFF" },
  // To the sheet's edges, where its numbers fade.
  dial: { marginHorizontal: -Tokens.layout.margin },
});

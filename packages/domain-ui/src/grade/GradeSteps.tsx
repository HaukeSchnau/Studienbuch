import { Checkable } from "@stu/ui/Checkable";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import type { Graded } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";

export interface GradeStepsProps {
  readonly scale: Graded;
  /** The whole value picked, or `null`. */
  readonly picked: number | null;
  readonly onPick: (step: number) => void;
}

/**
 * A scale's whole values as one press each, as profile round 2 drew them (D83): four points to a
 * row, the marks in one. The caller names the group as a radio group.
 */
export function GradeSteps({ scale, picked, onPick }: GradeStepsProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.steps}>
      {GradeText.steps(scale).map((step) => (
        <Checkable
          key={step}
          kind="radio"
          checked={step === picked}
          label={
            scale === "Marks"
              ? `Note ${String(step)}`
              : `${String(step)} ${step === 1 ? "Punkt" : "Punkte"}`
          }
          onPress={() => onPick(step)}
          style={({ pressed }) => [
            styles.step,
            scale === "Points" ? styles.point : styles.mark,
            { backgroundColor: step === picked ? color.accent : color.fieldFill },
            pressed ? styles.pressed : null,
          ]}
        >
          <Text
            variant="callout"
            weight="bold"
            style={{ color: step === picked ? color.onAccent : color.ink }}
          >
            {String(step)}
          </Text>
        </Checkable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
  step: {
    height: 44,
    borderRadius: Tokens.radius.cell,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  // Four to a row, since each keeps a 48-point target: 0 to 15 in four rows, the marks in one.
  point: { flexBasis: "22%", flexGrow: 1 },
  mark: { flexBasis: "14%", flexGrow: 1 },
  pressed: { opacity: 0.7 },
});

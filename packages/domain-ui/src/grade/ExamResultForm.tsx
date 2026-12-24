import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { FormProblem } from "../refusal/FormProblem.tsx";
import { GradeSteps } from "./GradeSteps.tsx";

export interface ExamResultFormProps {
  /** The subject and its Prüfungsfach, such as "Mathematik (P1)". */
  readonly about: string;
  /** The result entered, or `null` while the projection estimates it. */
  readonly entered: number | null;
  /** The estimate the projection uses while no result is entered, such as "≈ 10,5". */
  readonly estimate: Option.Option<string>;
  /** Why this device refused the last press, as a sentence. */
  readonly problem?: string | undefined;
  /** Saves at once: one press is the whole entry. */
  readonly onPick: (points: number) => void;
  /** Removes the result, so the projection estimates the exam again. */
  readonly onRemove: () => void;
  readonly onClose: () => void;
}

/** The sheet that enters an Abitur exam's result in points, or removes it. */
export function ExamResultForm({
  about,
  entered,
  estimate,
  problem,
  onPick,
  onRemove,
  onClose,
}: ExamResultFormProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.form}>
      <View style={styles.head}>
        <Text variant="title2" accessibilityRole="header" style={{ color: color.accent }}>
          Prüfungsergebnis
        </Text>
        <Text variant="callout" style={{ color: color.inkSoft }}>
          {about}
        </Text>
      </View>
      <Text variant="callout">
        {entered !== null
          ? "Das Abitur rechnet jetzt mit diesem Ergebnis."
          : Option.match(estimate, {
              onNone: () => "Trag das Ergebnis ein, sobald du es kennst.",
              onSome: (each) =>
                `Bis du das Ergebnis einträgst, rechnet Studienbuch mit ${each} aus deinem Stand.`,
            })}
      </Text>
      <View style={styles.part} accessibilityRole="radiogroup" aria-labelledby="exam-points">
        <Text variant="subhead" weight="bold" nativeID="exam-points">
          Punkte
        </Text>
        <GradeSteps scale="Points" picked={entered} onPick={onPick} />
      </View>
      {problem === undefined ? null : <FormProblem problem={problem} />}
      <View style={styles.actions}>
        {entered === null ? null : (
          <View style={styles.remove}>
            <Button small kind="danger" label="Löschen" onPress={onRemove} />
          </View>
        )}
        <Button small kind="secondary" label="Schließen" onPress={onClose} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.lg },
  head: { gap: Tokens.space.xxs },
  part: { gap: Tokens.space.sm },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: Tokens.space.sm,
    marginTop: Tokens.space.xs,
  },
  remove: { flexGrow: 1, alignItems: "flex-start" },
});

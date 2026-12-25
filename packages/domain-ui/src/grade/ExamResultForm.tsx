import { Heading } from "@stu/ui/Heading";
import { Link } from "@stu/ui/Link";
import { Shake } from "@stu/ui/Shake";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { GradeDial } from "./GradeDial.tsx";

export interface ExamResultFormProps {
  /** The subject and its Prüfungsfach, such as "Mathematik (P1)". */
  readonly about: string;
  /** What the dial shows, or `null` until the student turns it. */
  readonly points: number | null;
  readonly onChange: (points: number) => void;
  /** On the phones, for each number the dial passes. */
  readonly onTick: () => void;
  /** While it saves: the dial stands still, or it would show another number than the one saved. */
  readonly busy: boolean;
  /** Whether a result is entered, which the projection then counts. */
  readonly entered: boolean;
  /** The estimate the projection uses while no result is entered, such as "≈ 10,5". */
  readonly estimate: Option.Option<string>;
  /** How often "Eintragen" was pressed without points. The dial shakes once each time. */
  readonly shakes: number;
  /** Removes the result, so the projection estimates the exam again. */
  readonly onRemove: () => void;
}

/** Entering an Abitur exam's result in points on the dial, or removing it. Its button stands below. */
export function ExamResultForm({
  about,
  points,
  onChange,
  onTick,
  busy,
  entered,
  estimate,
  shakes,
  onRemove,
}: ExamResultFormProps) {
  const { color } = Theme.useTheme();
  const title = useFocusOnMount();

  return (
    <View style={styles.form}>
      <View ref={title} tabIndex={-1} style={styles.head}>
        <Heading variant="dates" accessibilityRole="header">
          Prüfungsergebnis
        </Heading>
        <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
          {about}
        </Text>
      </View>
      <Shake times={shakes}>
        <View style={busy ? styles.still : null}>
          <GradeDial
            scale="Points"
            value={points}
            halves={false}
            onChange={onChange}
            onTick={onTick}
          />
        </View>
      </Shake>
      <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
        {entered
          ? "Das Abitur rechnet jetzt mit diesem Ergebnis."
          : Option.match(estimate, {
              onNone: () => "Trag das Ergebnis ein, sobald du es kennst.",
              onSome: (each) =>
                `Bis du das Ergebnis einträgst, rechnet Studienbuch mit ${each} aus deinem Stand.`,
            })}
      </Text>
      {entered ? (
        <View style={styles.delete}>
          <Link tone="danger" icon="delete" label="Ergebnis löschen" onPress={onRemove} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.md, marginBottom: Tokens.space.lg },
  head: { borderRadius: Tokens.radius.cell },
  still: { pointerEvents: "none" },
  delete: { alignItems: "flex-start" },
});

import type { CivilTime } from "@stu/core";
import { Chips } from "@stu/ui/Chips";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { StyleSheet, View } from "react-native";

import type { Graded } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";

export interface SameDayChoiceProps {
  readonly scale: Graded;
  readonly date: CivilTime.PlainDate;
  /** The school year the grade belongs to, whose dates go without it. */
  readonly year: CivilTime.DateRange;
  /** The course's grades of the new one's kind on `date`, at least one. */
  readonly grades: ReadonlyArray<{ readonly value: number; readonly note: string | undefined }>;
  /** Whether the new grade replaces them. */
  readonly replacing: boolean;
  readonly onChange: (replacing: boolean) => void;
}

/**
 * What a new grade does with those of the same day and kind: it stands beside them, or replaces them if
 * the student says so. The sentence names what "Ersetzen" would delete.
 */
export function SameDayChoice({
  scale,
  date,
  year,
  grades,
  replacing,
  onChange,
}: SameDayChoiceProps) {
  const sentence = GradeText.sameDay(scale, date, year, grades);
  const one = grades.length === 1;

  useAnnounceStatus(sentence);

  return (
    <View style={styles.choice}>
      <Text variant="subhead" weight="bold" accessibilityLiveRegion="polite">
        {sentence}
      </Text>
      <Chips
        label={sentence}
        choices={[
          {
            label: one ? "Beide behalten" : "Alle behalten",
            chosen: !replacing,
            onPress: () => onChange(false),
          },
          {
            label: one ? "Ersetzen" : "Alle ersetzen",
            chosen: replacing,
            onPress: () => onChange(true),
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({ choice: { gap: Tokens.space.sm } });

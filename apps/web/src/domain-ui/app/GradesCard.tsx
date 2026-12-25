import { GradeMarker } from "@stu/domain-ui/grade/GradeMarker";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { StyleSheet, View } from "react-native";

/** The size of the grade kinds' markers. */
const marker = 64;

export interface Exam {
  readonly id: string;
  readonly points: number;
  readonly title: string;
  readonly date: string;
}

/**
 * Stand-in for the course page's grades until the page shows the app's own. `average` is the mean of
 * the exams, which the caller words.
 */
export function GradesCard({
  oral,
  average,
  exams,
  slot,
}: {
  oral: { readonly points: number; readonly date: string };
  /** The course's colour, behind the grade kinds. */
  slot: Tokens.SubjectSlot;
  average: string;
  exams: ReadonlyArray<Exam>;
}) {
  const { color } = Theme.useTheme();

  return (
    <Card style={styles.card}>
      <Text variant="title2" style={{ color: color.accent }}>
        Deine Noten
      </Text>
      <Summary
        kind="Oral"
        slot={slot}
        caption={`Mündliche Note, Stand ${oral.date}`}
        points={String(oral.points)}
      />
      <View style={[styles.divider, { backgroundColor: color.hairline }]} />
      <Summary kind="Written" slot={slot} caption="Schnitt der Klausuren" points={average} />
      <View style={styles.exams}>
        {exams.map((exam) => (
          <ExamTile exam={exam} key={exam.id} />
        ))}
      </View>
    </Card>
  );
}

function Summary({
  kind,
  slot,
  points,
  caption,
}: {
  kind: "Oral" | "Written";
  slot: Tokens.SubjectSlot;
  points: string;
  caption: string;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.summary}>
      <GradeMarker kind={kind} slot={slot} size={marker} />
      <View style={styles.grow}>
        <Text variant="figure">
          {points}
          <Text variant="title3"> Punkte</Text>
        </Text>
        <Text variant="subhead" weight="regular" style={{ color: color.inkSoft }}>
          {caption}
        </Text>
      </View>
    </View>
  );
}

function ExamTile({ exam }: { exam: Exam }) {
  const { color } = Theme.useTheme();

  return (
    <View style={[styles.tile, { backgroundColor: color.accentTint }]}>
      <Text variant="title1" style={[styles.points, { color: color.ink }]}>
        {exam.points}
      </Text>
      <View style={styles.grow}>
        <Text variant="headline" style={{ color: color.ink }}>
          {exam.title}
        </Text>
        <Text variant="subhead" weight="regular" style={{ color: color.inkSoft }}>
          Klausur vom {exam.date}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: Tokens.layout.cardPadding, gap: Tokens.space.lg },
  summary: { flexDirection: "row", alignItems: "center", gap: Tokens.space.lg },
  grow: { flex: 1 },
  divider: { height: StyleSheet.hairlineWidth },
  exams: { gap: Tokens.space.sm },
  tile: {
    flexDirection: "row",
    gap: Tokens.space.md,
    borderRadius: Tokens.radius.tile,
    paddingVertical: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
  },
  // Wide enough that the exam titles start on the same line as the texts beside the markers above:
  // tile padding + points + gap = marker + gap.
  points: { width: marker - Tokens.space.md },
});

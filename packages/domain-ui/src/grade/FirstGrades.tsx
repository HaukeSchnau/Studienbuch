import type { CivilTime } from "@stu/core";
import { Button } from "@stu/ui/Button";
import { Drawing } from "@stu/ui/Drawing";
import { Frame } from "@stu/ui/Frame";
import { Heading } from "@stu/ui/Heading";
import { Press } from "@stu/ui/Press";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import type { ComponentRef, ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { GradeArt } from "./GradeArt.ts";
import { type CourseLine, nextExam } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";
import { Subject } from "./SubjectScale.tsx";

export interface FirstGradesProps {
  /** No other Halbjahr has a grade either. */
  readonly first: boolean;
  readonly courses: ReadonlyArray<
    Pick<CourseLine, "id" | "subject" | "mark" | "examSubject" | "exams">
  >;
  readonly today: CivilTime.PlainDate;
  /** The school year the page names, whose dates go without it. */
  readonly year: CivilTime.DateRange;
  /** The button: a grade whose course the student still picks. */
  readonly onEnter: () => void;
  readonly onCourse: (courseId: string) => void;
  /** Takes each sticker's view (`useStickerPlaces`). */
  readonly hold: (courseId: string, view: ComponentRef<typeof View> | null) => void;
  /** Beside the courses' title, such as "Kurse ändern". */
  readonly action?: ReactNode;
}

/** A Halbjahr before its first grade: said once, with the way to enter it and the courses to tap. */
export function FirstGrades({
  first,
  courses,
  today,
  year,
  onEnter,
  onCourse,
  hold,
  action,
}: FirstGradesProps) {
  const { color } = Theme.useTheme();
  const large = useLargeFont();
  const room = Math.min(Frame.useFrame().width, Tokens.layout.contentMaxWidth);
  // Beside each other at large text, a word would break in the middle.
  const columns = large ? 1 : Math.max(1, Math.floor((room - 2 * Tokens.layout.margin) / least));

  return (
    <View style={styles.page}>
      <StackingRow fitsNarrow lead={<Drawing xml={GradeArt.drawings.Overall} size={84} />}>
        <View style={styles.words}>
          <Heading variant="title2" weight="black" accessibilityRole="header" aria-level={2}>
            Noch keine Noten
          </Heading>
          <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
            Mit der ersten steht hier dein Schnitt.
          </Text>
        </View>
      </StackingRow>
      <Button
        large
        block
        label={first ? "Erste Note eintragen" : "Note eintragen"}
        onPress={onEnter}
      />
      <View style={styles.courses}>
        <View style={styles.title}>
          <Heading variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
            Oder tipp auf den Kurs
          </Heading>
          {action}
        </View>
        <View style={styles.stickers}>
          {courses.map((course) => {
            const { id, subject, mark, examSubject } = course;

            const detail = [
              ...(examSubject === undefined ? [] : [GradeText.examSubject(examSubject)]),
              ...nextExam(course, today, year),
            ];

            return (
              <Press
                key={id}
                accessibilityRole="button"
                accessibilityLabel={[subject, ...detail].join(", ")}
                gives="cell"
                onPress={() => onCourse(id)}
                style={[styles.course, { width: `${100 / columns}%` }]}
              >
                <View ref={(view) => hold(id, view)} collapsable={false}>
                  <Subject mark={mark} size={40} />
                </View>
                <View style={styles.name}>
                  <Heading variant="headline" weight="heavy">
                    {subject}
                  </Heading>
                  {detail.length === 0 ? null : (
                    <Text
                      variant="subhead"
                      weight="bold"
                      style={[styles.detail, { color: color.inkSoft }]}
                    >
                      {detail.join(" · ")}
                    </Text>
                  )}
                </View>
              </Press>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/** The least a course takes: two beside each other on a phone, one on the narrowest. */
const least = 158;

const styles = StyleSheet.create({
  page: { gap: Tokens.space.xl },
  words: { gap: Tokens.space.xxs },
  courses: { gap: Tokens.space.sm },
  title: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "baseline",
    justifyContent: "space-between",
    columnGap: Tokens.space.md,
  },
  stickers: { flexDirection: "row", flexWrap: "wrap" },
  course: {
    paddingRight: Tokens.space.sm,
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  name: { flex: 1, minWidth: 0 },
  detail: { fontSize: 14, lineHeight: 19 },
});

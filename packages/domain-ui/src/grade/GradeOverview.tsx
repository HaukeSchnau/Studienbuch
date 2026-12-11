import { type CivilTime, type GradeRules, Standing } from "@stu/core";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import { Pressable, StyleSheet, View } from "react-native";

import { DateText } from "../calendar/DateText.ts";
import { ExamLine } from "../exam/ExamLine.ts";
import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { GradeMarker } from "./GradeMarker.tsx";
import { GradeText } from "./GradeText.ts";

/** One course of a term, as the Noten tab lists it. */
export interface CourseLine {
  readonly id: string;
  readonly subject: string;
  readonly mark: SubjectMark.Mark;
  readonly standing: Standing.Result;
  readonly parts: Standing.Parts;
  /** How many grades the course has in the term. */
  readonly grades: number;
  /** The course's exams in the term, in order of time. */
  readonly exams: ReadonlyArray<ExamLine>;
  /** P1 or P2 where the term's Schnitt weighs them (`GradeRules.weight`). */
  readonly examSubject: GradeRules.ExamSubject | undefined;
}

/** A scale that has grades to enter. */
export type Graded = Exclude<GradeRules.Scale, "Report">;

const blob = 30;

// The width of a label under the axis, centred on its point.
const tick = 24;

/** Blobs closer than this share of the line stack upwards. */
const crowded = 0.09;

/** The courses with a Stand and its value. */
const standing = (courses: ReadonlyArray<CourseLine>) =>
  courses.flatMap((course) =>
    Option.toArray(
      Option.map(Standing.value(course.standing), (value) => ({
        course,
        value: BigDecimal.toNumberUnsafe(value),
      })),
    ),
  );

/** The courses with a Stand, left to right, each on the lowest level where no other blob is near. */
const stacked = (
  axis: GradeText.Axis,
  courses: ReadonlyArray<{ readonly course: CourseLine; readonly value: number }>,
) => {
  const placed: Array<{
    readonly course: CourseLine;
    readonly at: number;
    readonly level: number;
  }> = [];

  const dots = courses
    .map(({ course, value }) => ({ course, at: GradeText.position(axis, value) }))
    .sort((a, b) => a.at - b.at);

  for (const dot of dots) {
    let level = 0;

    while (placed.some((each) => each.level === level && Math.abs(each.at - dot.at) < crowded)) {
      level += 1;
    }

    placed.push({ ...dot, level });
  }

  return placed;
};

export interface SchnittCardProps {
  readonly scale: Graded;
  readonly average: Option.Option<Standing.Average>;
  readonly courses: ReadonlyArray<CourseLine>;
}

/**
 * The Semesterschnitt over the term's courses, with ≈ while one of them counts with an estimate,
 * and each course with a Stand as its blob on a line over the range the Stands span, the Schnitt
 * marked on it (D83). The line only draws what the rows below say, so screen readers skip it.
 */
export function SchnittCard({ scale, average, courses }: SchnittCardProps) {
  const { color } = Theme.useTheme();
  const large = useLargeText();
  const values = standing(courses);

  const axis = GradeText.axis(
    scale,
    values.map((each) => each.value),
  );

  const dots = stacked(axis, values);
  const levels = dots.reduce((top, dot) => Math.max(top, dot.level + 1), 1);

  return (
    <Card style={styles.card}>
      <View style={large ? styles.stack : styles.top}>
        <View style={styles.shrink}>
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            Semesterschnitt
          </Text>
          {Option.match(average, {
            onNone: () => (
              <Text variant="title1" weight="bold" style={{ color: color.inkSoft }}>
                –
              </Text>
            ),
            onSome: (each) => (
              <Text
                variant="title1"
                weight="bold"
                numberOfLines={1}
                accessibilityLabel={`Semesterschnitt ${each.estimated ? "ungefähr " : ""}${GradeText.decimal(each.value)}`}
                style={[styles.big, { color: color.accent }]}
              >
                {`${each.estimated ? "≈\u00A0" : ""}${GradeText.decimal(each.value)}`}
              </Text>
            ),
          })}
        </View>
        <Text variant="footnote" style={[large ? null : styles.of, { color: color.inkSoft }]}>
          {Option.match(average, {
            onNone: () => "Noch keine Noten",
            onSome: GradeText.counted,
          })}
        </Text>
      </View>
      {Option.match(GradeText.doubled(courses), {
        onNone: () => null,
        onSome: (line) => (
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {line}
          </Text>
        ),
      })}
      <View style={[styles.line, { height: 30 + levels * (blob - 4) }]} aria-hidden>
        <View style={[styles.axis, { backgroundColor: color.hairline }]} />
        {axis.ticks.map((tick) => (
          <Text
            key={tick}
            variant="caption"
            style={[
              styles.tick,
              { left: `${GradeText.position(axis, tick) * 100}%`, color: color.inkSoft },
            ]}
          >
            {String(tick)}
          </Text>
        ))}
        {Option.match(average, {
          onNone: () => null,
          onSome: (each) => (
            <View
              style={[
                styles.mean,
                {
                  left: `${GradeText.position(axis, BigDecimal.toNumberUnsafe(each.value)) * 100}%`,
                  backgroundColor: color.accent,
                },
              ]}
            />
          ),
        })}
        {dots.map(({ course, at, level }) => (
          <View
            key={course.id}
            style={[styles.dot, { left: `${at * 100}%`, bottom: 22 + level * (blob - 4) }]}
          >
            <SubjectMarker mark={course.mark} size={blob} />
          </View>
        ))}
      </View>
    </Card>
  );
}

export interface CourseRowsProps {
  readonly courses: ReadonlyArray<CourseLine>;
  readonly today: CivilTime.PlainDate;
  readonly onOpen: (courseId: string) => void;
}

/** The term's courses, each with its Mitarbeit, its Klausuren's mean and its Stand. */
export function CourseRows({ courses, today, onOpen }: CourseRowsProps) {
  return (
    <Card>
      {courses.map((course, index) => (
        <CourseRow
          key={course.id}
          course={course}
          today={today}
          divided={index > 0}
          onOpen={onOpen}
        />
      ))}
    </Card>
  );
}

function CourseRow({
  course,
  today,
  divided,
  onOpen,
}: {
  readonly course: CourseLine;
  readonly today: CivilTime.PlainDate;
  readonly divided: boolean;
  readonly onOpen: (courseId: string) => void;
}) {
  const { color } = Theme.useTheme();
  const large = useLargeText();
  const stand = GradeText.stand(course.standing);
  const oral = Option.map(course.parts.oral, (grade) => GradeText.value(grade.value));
  const written = Option.map(course.parts.written, GradeText.decimal);

  const exam = Option.map(
    ExamLine.next(course.exams, today),
    (next) => `${ExamLine.name(next)} ${DateText.short(next.date, today)}`,
  );

  const detail = [
    ...(course.examSubject === undefined ? [] : [GradeText.examSubject(course.examSubject)]),
    Option.getOrElse(exam, () =>
      course.standing._tag === "Entered"
        ? `Gesamtnote vom ${DateText.dayMonth(course.standing.grade.date, today)}`
        : course.grades === 0
          ? "Noch keine Noten"
          : `${String(course.grades)} ${course.grades === 1 ? "Note" : "Noten"}`,
    ),
  ].join(" · ");

  const label = [
    course.subject,
    ...(course.examSubject === undefined
      ? []
      : [`Prüfungsfach ${GradeText.examSubject(course.examSubject)}`]),
    ...Option.toArray(Option.map(exam, (text) => `als Nächstes ${text}`)),
    Option.match(stand, {
      onNone: () => "noch kein Stand",
      onSome: (shown) => `${shown.label} ${GradeText.spoken(shown)}`,
    }),
    `mündlich ${Option.getOrElse(oral, () => "keine")}`,
    `schriftlich ${Option.getOrElse(written, () => "keine")}`,
  ].join(", ");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onOpen(course.id)}
      style={({ pressed }) => [
        styles.row,
        divided ? { borderTopWidth: 1, borderColor: color.hairline } : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <StackingRow
        lead={<SubjectMarker mark={course.mark} size={40} />}
        trail={
          <View style={styles.figures}>
            <View style={styles.parts}>
              <Part kind="Oral" slot={course.mark.slot} value={oral} />
              <Part kind="Written" slot={course.mark.slot} value={written} />
            </View>
            <StandNumber stand={stand} />
            <Icon name="chevron" color={color.inkSoft} size={18} />
          </View>
        }
      >
        <View style={styles.name}>
          <Text variant="headline" weight="bold" numberOfLines={large ? undefined : 1}>
            {course.subject}
          </Text>
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {detail}
          </Text>
        </View>
      </StackingRow>
    </Pressable>
  );
}

function Part({
  kind,
  slot,
  value,
}: {
  readonly kind: "Oral" | "Written";
  readonly slot: SubjectMark.Mark["slot"];
  readonly value: Option.Option<string>;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.part}>
      <GradeMarker kind={kind} slot={slot} size={18} />
      <Text variant="footnote" weight="semibold" style={{ color: color.inkSoft }}>
        {Option.getOrElse(value, () => "–")}
      </Text>
    </View>
  );
}

/** A Stand as the rows show it, big, with a small ≈ before an estimate. */
export function StandNumber({ stand }: { readonly stand: Option.Option<GradeText.Stand> }) {
  const { color } = Theme.useTheme();

  return Option.match(stand, {
    onNone: () => (
      <Text variant="title2" weight="bold" style={[styles.stand, { color: color.inkSoft }]}>
        –
      </Text>
    ),
    onSome: (shown) => (
      <Text variant="title2" weight="bold" style={[styles.stand, { color: color.ink }]}>
        {shown.approx ? (
          <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
            {"≈ "}
          </Text>
        ) : null}
        {shown.text}
      </Text>
    ),
  });
}

const styles = StyleSheet.create({
  card: { padding: Tokens.layout.cardPadding, gap: Tokens.space.md },
  top: { flexDirection: "row", alignItems: "flex-start", gap: Tokens.space.md },
  stack: { gap: Tokens.space.xxs },
  shrink: { flex: 1, gap: Tokens.space.xxs },
  big: { fontVariant: ["tabular-nums"] },
  of: { textAlign: "right", maxWidth: 150 },
  line: { marginHorizontal: blob / 2 },
  axis: { position: "absolute", left: 0, right: 0, bottom: 20, height: 2, borderRadius: 1 },
  tick: {
    position: "absolute",
    bottom: 0,
    width: tick,
    marginLeft: -tick / 2,
    textAlign: "center",
  },
  mean: { position: "absolute", bottom: 14, top: 0, width: 2, marginLeft: -1, opacity: 0.6 },
  dot: { position: "absolute", marginLeft: -blob / 2 },
  row: {
    justifyContent: "center",
    minHeight: Tokens.layout.minTarget + Tokens.space.lg,
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.md,
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
  name: { gap: Tokens.space.xxs },
  // On the narrowest screens the Stand wraps below the parts rather than being cut off.
  figures: {
    flexShrink: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: Tokens.space.md,
  },
  parts: { gap: Tokens.space.xxs },
  part: { flexDirection: "row", alignItems: "center", gap: Tokens.space.xs, minWidth: 54 },
  stand: { minWidth: 56, textAlign: "right", fontVariant: ["tabular-nums"] },
});

import { Press } from "@stu/ui/Press";
import { type CivilTime, DateText, type GradeRules, type Standing } from "@stu/core";
import { Drawing } from "@stu/ui/Drawing";
import { StackingRow } from "@stu/ui/StackingRow";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { ExamLine } from "../exam/ExamLine.ts";
import { Figures } from "./Figures.tsx";
import { GradeArt } from "./GradeArt.ts";
import { GradeText } from "./GradeText.ts";

export interface CourseFiguresProps {
  readonly standing: Standing.Result;
  readonly parts: Standing.Parts;
  /** The school year the page names, whose dates go without it. */
  readonly year: CivilTime.DateRange;
}

/**
 * The course's Stand, its Klausuren's mean and its oral grade as numbers on the canvas (D147), and when
 * grades came after an entered Stand, how many and the estimate with them (D84).
 */
export function CourseFigures({ standing, parts, year }: CourseFiguresProps) {
  const { color } = Theme.useTheme();
  const stand = GradeText.stand(standing);

  return (
    <View style={styles.figures}>
      <Figures
        small
        figures={[
          {
            label:
              standing._tag === "Entered"
                ? `${GradeText.title({ kind: "Overall", endOfTerm: standing.grade.endOfTerm })} vom\u00A0${DateText.dayMonthIn(standing.grade.date, year)}`
                : "Stand",
            value: stand,
            tone: "accent",
          },
          {
            label: "Klausuren",
            value: Option.map(parts.written, (mean) => ({
              text: GradeText.decimal(mean),
              approx: false,
            })),
          },
          {
            label: GradeText.kinds.Oral,
            value: Option.map(parts.oral, (grade) => ({
              text: GradeText.value(grade.value),
              approx: false,
            })),
          },
        ]}
      />
      {Option.match(GradeText.newer(standing), {
        onNone: () => null,
        onSome: (line) => (
          <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
            {line}
          </Text>
        ),
      })}
    </View>
  );
}

/** One grade as the course's list shows it. */
export interface GradeLine {
  readonly id: string;
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: string | undefined;
  /** An `Overall` that stands in the term's Zeugnis. */
  readonly endOfTerm: boolean;
  /** This device hasn't sent it yet, shown while it is offline. */
  readonly waiting: boolean;
  /** The grade's scale when the term's is another: it shows on its own and doesn't count. */
  readonly otherScale: GradeRules.Graded | undefined;
  /** The one that counts of several `Oral` or `Overall` grades in the course. */
  readonly counts: boolean;
}

export interface GradeListProps {
  /** Newest first. */
  readonly grades: ReadonlyArray<GradeLine>;
  /** The school year the page names, whose dates go without it. */
  readonly year: CivilTime.DateRange;
  /** Opens a grade to correct or delete it; absent where grades can't be changed. */
  readonly onOpen?: ((id: string) => void) | undefined;
}

/** Every grade of the course in the term as a plain row, newest first, each with its kind. */
export function GradeList({ grades, year, onOpen }: GradeListProps) {
  const { color } = Theme.useTheme();

  return grades.length === 0 ? (
    <Text variant="callout" weight="bold" style={{ color: color.inkSoft }}>
      Noch keine Noten in diesem Halbjahr.
    </Text>
  ) : (
    <View>
      {grades.map((grade, index) => (
        <GradeRow key={grade.id} grade={grade} year={year} divided={index > 0} onOpen={onOpen} />
      ))}
    </View>
  );
}

function GradeRow({
  grade,
  year,
  divided,
  onOpen,
}: {
  readonly grade: GradeLine;
  readonly year: CivilTime.DateRange;
  readonly divided: boolean;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  const { color } = Theme.useTheme();

  const title = [GradeText.title(grade), ...(grade.note === undefined ? [] : [grade.note])].join(
    ": ",
  );

  const value = GradeText.value(grade.value);

  const details = [
    DateText.shortIn(grade.date, year),
    ...(grade.counts ? ["zählt"] : []),
    ...(grade.waiting ? ["wartet auf Verbindung"] : []),
  ];

  const apart = grade.otherScale === undefined ? [] : [GradeText.apart(grade.otherScale)];

  const content = (
    <StackingRow
      fitsNarrow
      lead={<Drawing xml={GradeArt.drawings[grade.kind]} size={40} />}
      trail={
        <Text
          variant="title2"
          weight="black"
          style={[
            styles.value,
            { color: grade.otherScale === undefined ? color.ink : color.inkSoft },
          ]}
        >
          {value}
        </Text>
      }
    >
      <Text variant="headline" weight="heavy">
        {title}
      </Text>
      {[details.join(" · "), ...apart].map((line) => (
        <Text
          key={line}
          variant="subhead"
          weight="bold"
          style={[styles.detail, { color: color.inkSoft }]}
        >
          {line}
        </Text>
      ))}
    </StackingRow>
  );

  const rowStyle = [styles.row, divided ? { borderTopWidth: 1, borderColor: color.rule } : null];

  return onOpen === undefined ? (
    <View style={rowStyle}>{content}</View>
  ) : (
    <Press
      accessibilityRole="button"
      accessibilityLabel={[`${title}: ${value}`, ...details, ...apart].join(", ")}
      onPress={() => onOpen(grade.id)}
      style={({ pressed }) => [...rowStyle, styles.pressable, pressed ? styles.pressed : null]}
    >
      {content}
    </Press>
  );
}

export interface ExamListProps {
  /** In order of time. */
  readonly exams: ReadonlyArray<ExamLine>;
  readonly today: CivilTime.PlainDate;
}

/** The course's exams in the term: those ahead, the next one with the days until it, then the past. */
export function ExamList({ exams, today }: ExamListProps) {
  const { ahead, past } = ExamLine.split(exams, today);

  return (
    <View style={styles.exams}>
      <Exams
        title={ahead.length === 1 ? "Nächste Klausur" : "Nächste Klausuren"}
        exams={ahead}
        today={today}
      />
      <Exams
        title={past.length === 1 ? "Vergangene Klausur" : "Vergangene Klausuren"}
        exams={past}
        today={today}
        past
      />
    </View>
  );
}

function Exams({
  title,
  exams,
  today,
  past = false,
}: ExamListProps & { readonly title: string; readonly past?: boolean }) {
  const { color } = Theme.useTheme();
  const next = ExamLine.next(exams, today);
  // Beside the days until it, the date would break.
  const large = useLargeFont();

  return exams.length === 0 ? null : (
    <View>
      <Heading variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
        {title}
      </Heading>
      {exams.map((exam, index) => {
        const when = DateText.medium(exam.date);
        const name = ExamLine.name(exam);

        // The title already says "Klausur".
        const what = [
          ...(ExamLine.short(name) === "Klausur" ? [] : [name]),
          DateText.range(exam.start, exam.end),
        ].join(" · ");

        const until = Option.filter(next, (each) => each.id === exam.id).pipe(
          Option.map((each) => ExamLine.until(each.date, today)),
        );

        return (
          <View
            key={exam.id}
            accessible
            accessibilityLabel={[when, what, ...Option.toArray(until)].join(", ")}
            style={[
              styles.row,
              large ? null : styles.exam,
              index > 0 ? { borderTopWidth: 1, borderColor: color.rule } : null,
            ]}
          >
            <View style={large ? null : styles.text}>
              <Text
                variant="headline"
                weight="heavy"
                style={{ color: past ? color.inkSoft : color.ink }}
              >
                {when}
              </Text>
              <Text
                variant="subhead"
                weight="bold"
                style={[styles.detail, { color: color.inkSoft }]}
              >
                {what}
              </Text>
            </View>
            {Option.match(until, {
              onNone: () => null,
              onSome: (text) => (
                <Text variant="subhead" weight="heavy" style={{ color: color.accent }}>
                  {text}
                </Text>
              ),
            })}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  figures: { gap: Tokens.space.sm },
  exams: { gap: Tokens.space.xl },
  row: { justifyContent: "center", minHeight: 64, paddingVertical: Tokens.space.sm },
  detail: { fontSize: 14, lineHeight: 19 },
  value: { textAlign: "right", fontVariant: ["tabular-nums"] },
  exam: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  pressable: { cursor: "pointer" },
  pressed: { opacity: 0.7 },
  text: { flex: 1 },
});

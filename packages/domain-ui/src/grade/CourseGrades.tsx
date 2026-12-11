import { CivilTime, type GradeRules, type Standing } from "@stu/core";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { Pressable, StyleSheet, View } from "react-native";

import { DateText } from "../calendar/DateText.ts";
import { ExamLine } from "../exam/ExamLine.ts";
import { GradeMarker } from "./GradeMarker.tsx";
import { GradeText } from "./GradeText.ts";

// A grade's bubble in "Alle Noten". A Stand row's marker sits in a slot as wide, so the texts of both
// cards start on one line.
const bubble = 44;

const marker = 36;

export interface StandRowsProps {
  readonly standing: Standing.Result;
  readonly parts: Standing.Parts;
  /** The course's colour, which the grade kinds' blobs take. */
  readonly slot: Tokens.SubjectSlot;
  readonly today: CivilTime.PlainDate;
}

/**
 * The course's Stand, its Mitarbeit and its Klausuren's mean, one row each as legacy's "Deine
 * Noten" (D83), and when grades came after an entered Gesamtnote, how many and the estimate with
 * them (D84).
 */
export function StandRows({ standing, parts, slot, today }: StandRowsProps) {
  const stand = GradeText.stand(standing);

  return (
    <Card>
      <StandRow
        kind="Overall"
        slot={slot}
        label={Option.match(stand, { onNone: () => "Stand", onSome: (shown) => shown.label })}
        detail={GradeText.newer(standing, today)}
        value={Option.map(stand, (shown) => (shown.approx ? `≈ ${shown.text}` : shown.text))}
        spoken={Option.map(stand, GradeText.spoken)}
      />
      <StandRow
        kind="Oral"
        slot={slot}
        label="mündlich"
        value={Option.map(parts.oral, (grade) => GradeText.value(grade.value))}
        divided
      />
      <StandRow
        kind="Written"
        slot={slot}
        label="schriftlich"
        value={Option.map(parts.written, GradeText.decimal)}
        divided
      />
    </Card>
  );
}

function StandRow({
  kind,
  slot,
  label,
  detail = Option.none(),
  value,
  spoken = value,
  divided = false,
}: {
  readonly kind: GradeRules.Kind;
  readonly slot: Tokens.SubjectSlot;
  readonly label: string;
  readonly detail?: Option.Option<string>;
  readonly value: Option.Option<string>;
  readonly spoken?: Option.Option<string>;
  readonly divided?: boolean;
}) {
  const { color } = Theme.useTheme();

  return (
    <View
      accessible
      accessibilityLabel={[
        `${label}: ${Option.getOrElse(spoken, () => "noch nichts")}`,
        ...Option.toArray(detail),
      ].join(", ")}
      style={[styles.stand, divided ? { borderTopWidth: 1, borderColor: color.hairline } : null]}
    >
      <View style={styles.marker}>
        <GradeMarker kind={kind} slot={slot} size={marker} />
      </View>
      <View style={styles.text}>
        <Text variant="headline">{label}</Text>
        {Option.match(detail, {
          onNone: () => null,
          onSome: (line) => (
            <Text variant="footnote" style={{ color: color.inkSoft }}>
              {line}
            </Text>
          ),
        })}
      </View>
      <Text
        variant="title2"
        weight="bold"
        style={[styles.value, { color: Option.isSome(value) ? color.ink : color.inkSoft }]}
      >
        {Option.getOrElse(value, () => "–")}
      </Text>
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
  /** A Gesamtnote that is the term's Zeugnisnote. */
  readonly endOfTerm: boolean;
  /** This device hasn't sent it yet, shown while it is offline. */
  readonly waiting: boolean;
  /** The grade's scale when the term's is another: it shows on its own and doesn't count. */
  readonly otherScale: GradeRules.Graded | undefined;
}

export interface GradeListProps {
  /** Newest first. */
  readonly grades: ReadonlyArray<GradeLine>;
  readonly slot: Tokens.SubjectSlot;
  readonly today: CivilTime.PlainDate;
  /** Opens a grade to correct or delete it; absent where grades can't be changed. */
  readonly onOpen?: ((id: string) => void) | undefined;
}

/** "Alle Noten": every grade of the course in the term, newest first, each with its kind. */
export function GradeList({ grades, slot, today, onOpen }: GradeListProps) {
  const { color } = Theme.useTheme();

  return (
    <Card title="Alle Noten">
      {grades.length === 0 ? (
        <Text variant="callout" style={[styles.none, { color: color.inkSoft }]}>
          Noch keine Noten in diesem Halbjahr.
        </Text>
      ) : (
        grades.map((grade, index) => (
          <GradeRow
            key={grade.id}
            grade={grade}
            slot={slot}
            today={today}
            divided={index > 0}
            onOpen={onOpen}
          />
        ))
      )}
    </Card>
  );
}

function GradeRow({
  grade,
  slot,
  today,
  divided,
  onOpen,
}: {
  readonly grade: GradeLine;
  readonly slot: Tokens.SubjectSlot;
  readonly today: CivilTime.PlainDate;
  readonly divided: boolean;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  const { color, subject } = Theme.useTheme();
  const title = [GradeText.title(grade), ...(grade.note === undefined ? [] : [grade.note])];
  const when = DateText.short(grade.date, today);
  const value = GradeText.value(grade.value);
  const apart = grade.otherScale === undefined ? undefined : GradeText.apart(grade.otherScale);

  const content = (
    <>
      <View style={[styles.bubble, { backgroundColor: subject[slot].tint }]}>
        <Text variant="headline" weight="bold" style={{ color: subject[slot].text }}>
          {value}
        </Text>
      </View>
      <View style={styles.text}>
        <Text variant="headline" numberOfLines={2}>
          {title.join(", ")}
        </Text>
        <View style={styles.when}>
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            {when}
          </Text>
          {grade.waiting ? (
            <Text variant="footnote" weight="semibold" style={{ color: color.inkSoft }}>
              · wartet auf Verbindung
            </Text>
          ) : null}
        </View>
        {apart === undefined ? null : (
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {apart}
          </Text>
        )}
      </View>
      {onOpen === undefined ? null : <Icon name="chevron" color={color.inkSoft} size={18} />}
    </>
  );

  const rowStyle = [
    styles.grade,
    divided ? { borderTopWidth: 1, borderColor: color.hairline } : null,
  ];

  return onOpen === undefined ? (
    <View style={rowStyle}>{content}</View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        `${title.join(", ")}: ${value}`,
        when,
        ...(grade.waiting ? ["wartet auf Verbindung"] : []),
        ...(apart === undefined ? [] : [apart]),
      ].join(", ")}
      onPress={() => onOpen(grade.id)}
      style={({ pressed }) => [...rowStyle, styles.pressable, pressed ? styles.pressed : null]}
    >
      {content}
    </Pressable>
  );
}

export interface ExamListProps {
  /** In order of time. */
  readonly exams: ReadonlyArray<ExamLine>;
  readonly today: CivilTime.PlainDate;
}

/** "Klausuren": the course's exams in the term, the next one with the days until it. */
export function ExamList({ exams, today }: ExamListProps) {
  const { color } = Theme.useTheme();
  const next = ExamLine.next(exams, today);

  return (
    <Card title="Klausuren">
      {exams.map((exam, index) => {
        const when = DateText.medium(exam.date);
        const what = `${ExamLine.name(exam)} · ${DateText.range(exam.start, exam.end)}`;

        const until = Option.filter(next, (each) => each.id === exam.id).pipe(
          Option.map((each) => ExamLine.until(each.date, today)),
        );

        const past = CivilTime.order(exam.date, today) < 0;

        return (
          <View
            key={exam.id}
            accessible
            accessibilityLabel={[when, what, ...Option.toArray(until)].join(", ")}
            style={[
              styles.exam,
              index > 0 ? { borderTopWidth: 1, borderColor: color.hairline } : null,
            ]}
          >
            <View style={styles.text}>
              <Text variant="headline" style={{ color: past ? color.inkSoft : color.ink }}>
                {when}
              </Text>
              <Text variant="subhead" style={{ color: color.inkSoft }}>
                {what}
              </Text>
            </View>
            {Option.match(until, {
              onNone: () => null,
              onSome: (text) => (
                <Text variant="footnote" weight="semibold" style={{ color: color.accent }}>
                  {text}
                </Text>
              ),
            })}
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  stand: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.sm,
  },
  marker: { width: bubble, alignItems: "center" },
  value: { textAlign: "right", fontVariant: ["tabular-nums"] },
  none: { paddingHorizontal: Tokens.layout.cardPadding, paddingBottom: Tokens.space.lg },
  grade: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.md,
    minHeight: Tokens.layout.minTarget + Tokens.space.lg,
  },
  exam: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.md,
  },
  pressable: { cursor: "pointer" },
  pressed: { opacity: 0.7 },
  bubble: {
    width: bubble,
    height: bubble,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, gap: Tokens.space.xxs },
  when: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
});

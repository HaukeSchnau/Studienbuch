import { ChosenGround } from "@stu/ui/ChosenGround";
import { Press } from "@stu/ui/Press";
import type { Standing } from "@stu/core";
import { type CivilTime, DateText, type GradeRules } from "@stu/core";
import { Heading } from "@stu/ui/Heading";
import { Lands } from "@stu/ui/Lands";
import type { Place } from "@stu/ui/useLands";
import { useFocusReturns } from "@stu/ui/useFocusReturns";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { ExamLine } from "../exam/ExamLine.ts";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { GradeText } from "./GradeText.ts";
import { Ranking } from "./Ranking.ts";
import { Subject } from "./SubjectScale.tsx";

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

export interface CourseRowsProps {
  /** The term's scale, which says whether a high value or a low one is the better. */
  readonly scale: Option.Option<Graded>;
  readonly courses: ReadonlyArray<CourseLine>;
  readonly today: CivilTime.PlainDate;
  /** The school year the page names, whose dates go without it. */
  readonly year: CivilTime.DateRange;
  readonly onOpen: (courseId: string) => void;
  /** Where the stickers fly in from as the Halbjahr gets its first grade (`useStickerPlaces`). */
  readonly landing?: {
    readonly of: (courseId: string) => Place | undefined;
    /** Whether the row stands in for a sticker, and so takes the focus that was on it. */
    readonly had: (courseId: string) => boolean;
    /** Whether the student sees the page, rather than a sheet over it. */
    readonly visible: boolean;
  };
  /** The course that stands beside the list. `undefined` where there is none. */
  readonly chosen?: string | undefined;
}

/** The courses as the list has them, the best Stand first. */
export const inOrder = <A extends CourseLine>(
  scale: Option.Option<Graded>,
  courses: ReadonlyArray<A>,
): ReadonlyArray<A> => Arr.sort(courses, Ranking.bestFirst(scale));

/** "Klausur Fr, 1.1." while one is ahead. */
export const nextExam = (
  { exams }: Pick<CourseLine, "exams">,
  today: CivilTime.PlainDate,
  year: CivilTime.DateRange,
): ReadonlyArray<string> =>
  Option.toArray(
    Option.map(
      ExamLine.next(exams, today),
      (next) => `${ExamLine.name(next)} ${DateText.shortIn(next.date, year)}`,
    ),
  );

/** The term's courses as plain rows on the canvas, the best Stand first, each with its Stand. */
export function CourseRows({
  scale,
  courses,
  today,
  year,
  onOpen,
  landing,
  chosen,
}: CourseRowsProps) {
  // A later one comes to a page that has its rows already.
  const isFirstGrade = courses.reduce((sum, { grades }) => sum + grades, 0) === 1;

  return (
    <View>
      {inOrder(scale, courses).map((course, index) => {
        const lands = isFirstGrade && course.grades === 1 ? landing : undefined;

        return (
          <CourseRow
            key={course.id}
            course={course}
            today={today}
            year={year}
            divided={index > 0}
            onOpen={onOpen}
            from={lands?.of(course.id)}
            returns={lands?.had(course.id) === true && lands.visible}
            visible={landing?.visible ?? true}
            chosen={chosen === undefined ? undefined : course.id === chosen}
          />
        );
      })}
    </View>
  );
}

function CourseRow({
  course,
  today,
  year,
  divided,
  onOpen,
  from,
  returns,
  visible,
  chosen,
}: {
  readonly course: CourseLine;
  readonly today: CivilTime.PlainDate;
  readonly year: CivilTime.DateRange;
  readonly divided: boolean;
  readonly onOpen: (courseId: string) => void;
  readonly from: Place | undefined;
  /** The keyboard focus comes to it from the first page (`useFocusReturns`). */
  readonly returns: boolean;
  readonly visible: boolean;
  readonly chosen: boolean | undefined;
}) {
  const { color } = Theme.useTheme();
  const stand = GradeText.stand(course.standing);
  const row = useFocusReturns(returns, closes);

  const detail = [
    ...(course.examSubject === undefined ? [] : [GradeText.weighed(course.examSubject)]),
    ...nextExam(course, today, year),
    ...(course.grades === 0 ? ["noch keine Noten"] : []),
  ];

  const label = [
    course.subject,
    Option.match(stand, {
      onNone: () => "noch kein Stand",
      onSome: (shown) => `${shown.label} ${GradeText.spoken(shown)}`,
    }),
    ...detail,
  ].join(", ");

  return (
    <Press
      ref={row}
      accessibilityRole="button"
      accessibilityLabel={label}
      // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
      aria-pressed={chosen}
      accessibilityState={chosen === undefined ? undefined : { selected: chosen }}
      onPress={() => onOpen(course.id)}
      style={({ pressed }) => [
        styles.row,
        divided ? { borderTopWidth: 1, borderColor: color.rule } : null,
        // Its sticker crosses the rows below.
        from === undefined ? null : styles.over,
        pressed ? styles.pressed : null,
      ]}
    >
      {chosen === true ? <ChosenGround /> : null}
      <StackingRow
        fitsNarrow
        lead={
          from === undefined ? (
            <Subject mark={course.mark} size={40} />
          ) : (
            <Lands from={from} visible={visible} delay={closes}>
              <Subject mark={course.mark} size={40} />
            </Lands>
          )
        }
        trail={<StandNumber stand={stand} />}
      >
        <Heading variant="headline" weight="heavy">
          {course.subject}
        </Heading>
        {detail.length === 0 ? null : (
          <Text variant="subhead" weight="bold" style={[styles.detail, { color: color.inkSoft }]}>
            {detail.join(" · ")}
          </Text>
        )}
      </StackingRow>
    </Press>
  );
}

/** A Stand at the end of its row, with a small ≈ before an estimate. */
function StandNumber({ stand }: { readonly stand: Option.Option<GradeText.Stand> }) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.stand}>
      {Option.exists(stand, ({ approx }) => approx) ? (
        <Text variant="callout" weight="black" style={{ color: color.inkSoft }}>
          ≈
        </Text>
      ) : null}
      <Text
        variant="title2"
        weight="black"
        style={[styles.number, { color: Option.isNone(stand) ? color.inkSoft : color.ink }]}
      >
        {Option.match(stand, { onNone: () => "–", onSome: ({ text }) => text })}
      </Text>
    </View>
  );
}

/** The sheet over the page needs so long to clear it, in ms. */
export const closes = 220;

const styles = StyleSheet.create({
  row: {
    justifyContent: "center",
    minHeight: 60,
    paddingVertical: Tokens.space.sm,
    cursor: "pointer",
  },
  over: { zIndex: 1 },
  pressed: { opacity: 0.7 },
  detail: { fontSize: 14, lineHeight: 19 },
  stand: { flexDirection: "row", alignItems: "baseline", gap: Tokens.space.xxs },
  number: { fontVariant: ["tabular-nums"] },
});

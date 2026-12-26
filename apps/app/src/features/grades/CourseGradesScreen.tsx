import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { GradeRules, Term } from "@stu/core";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { CourseFigures, ExamList, GradeList } from "@stu/domain-ui/grade/CourseGrades";
import { GradeCurve } from "@stu/domain-ui/grade/GradeCurve";
import { Subject } from "@stu/domain-ui/grade/SubjectScale";
import { Button } from "@stu/ui/Button";
import { PillChoice } from "@stu/ui/PillChoice";
import { Segments } from "@stu/ui/Segments";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont, useLargeText } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { locked, Notice } from "../../ui/Notice.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeRefused } from "./GradeRefused.ts";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

/**
 * A course's grades in one term, one level below Noten (D83): its Stand, its Klausuren's mean
 * and its oral grade on top, then every grade newest first, and "Note eintragen". A grade opens the
 * sheet to correct or delete it.
 */
export function CourseGradesScreen() {
  const { courseId, halbjahr } = useLocalSearchParams<{ courseId: string; halbjahr?: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="" back={GradesRoutes.tab} bar={{}} />,
    onSome: (accountId) => (
      <AccountCourse accountId={accountId} courseId={courseId} termId={halbjahr} />
    ),
  });
}

function AccountCourse({
  accountId,
  courseId,
  termId,
}: {
  readonly accountId: string;
  readonly courseId: string;
  readonly termId: string | undefined;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const status = useAtomValue(GradesState.screen(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);
  const mark = useAtomSet(GradesState.markExamSubject(accountId));
  const large = useLargeFont();
  // Its six parts are too narrow for "Nein" on the narrowest phone too.
  const ExamSubjectChoice = useLargeText() ? PillChoice : Segments;

  // Its name stands in the notebook.
  if (Option.isNone(status)) {
    return <HeroScreen title="" back={GradesRoutes.tab} bar={{}} refresh={refresh} />;
  }

  const { today, offline, reading } = status.value;

  const books = Option.match(reading, {
    onNone: () => [],
    onSome: (held) => Gradebook.terms(held, today),
  });

  const term = Term.shown(books, today, termId);

  const course = Option.flatMap(term, (each) =>
    Option.fromNullishOr(each.courses.find((one) => one.id === courseId)),
  );

  const scale = Option.flatMap(term, Gradebook.scale);

  // P1 to P5 are marked by subject, in the Qualifikationsphase.
  const marking = Option.all({ held: reading, book: term, chosen: course }).pipe(
    Option.flatMap(({ held, book, chosen }) =>
      book.examSubjects && chosen.chosen && chosen.subjectId !== undefined
        ? Option.some({
            notebook: held.notebook,
            subjectId: chosen.markedSubject ?? chosen.subjectId,
            current: markOf(chosen.examSubject),
          })
        : Option.none(),
    ),
  );

  const enterable = Option.filter(
    term,
    () => Option.isSome(scale) && Option.exists(course, ({ chosen }) => chosen),
  );

  // The note on a refused grade already says why the course isn't here.
  const said = Option.exists(reading, ({ refusals }) =>
    refusals.some((each) => GradeRefused.isOfCourse(each, courseId)),
  );

  const allGrades = (
    <View style={styles.action}>
      <Button
        small
        kind="action"
        label="Alle Noten"
        onPress={() => router.replace(GradesRoutes.tab)}
      />
    </View>
  );

  return (
    <HeroScreen
      title={Option.match(course, { onNone: () => "Noten", onSome: (each) => each.subject })}
      subtitle={Option.getOrUndefined(Option.map(term, (each) => each.name))}
      leading={Option.getOrUndefined(
        Option.map(course, (each) => (
          <View aria-hidden>
            <Subject mark={each.mark} size={76} />
          </View>
        )),
      )}
      bar={{
        action: Option.getOrUndefined(
          Option.map(enterable, (book) => ({
            label: "Note eintragen",
            icon: "plus" as const,
            onPress: () => router.push(GradesRoutes.add(courseId, book.id)),
          })),
        ),
      }}
      back={GradesRoutes.tab}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => <GradeRefusals accountId={accountId} reading={value} />,
      })}
      {status.value.locked ? (
        <Notice {...locked("Deine Noten")} />
      ) : !status.value.readable ? null : Option.isNone(term) || Option.isNone(course) ? (
        said ? (
          allGrades
        ) : (
          <Notice
            title="Diesen Kurs gibt es hier nicht"
            text="Er ist nicht in deiner Kurswahl für dieses Halbjahr."
            action={allGrades}
          />
        )
      ) : (
        <View style={styles.content}>
          {Option.match(scale, {
            onNone: () => null,
            onSome: (each) => (
              <>
                <CourseFigures
                  standing={course.value.standing}
                  parts={course.value.parts}
                  year={term.value.year}
                />
                {large ||
                course.value.entries.every(({ otherScale }) => otherScale !== undefined) ? null : (
                  <GradeCurve
                    scale={each}
                    grades={course.value.entries}
                    dates={term.value.dates}
                    slot={course.value.mark.slot}
                  />
                )}
              </>
            ),
          })}
          <GradeList
            grades={course.value.entries}
            year={term.value.year}
            onOpen={
              Option.isSome(scale)
                ? (id) => router.push(GradesRoutes.edit(courseId, id))
                : undefined
            }
          />
          {course.value.exams.length > 0 ? (
            <ExamList exams={course.value.exams} today={today} />
          ) : null}
          {Option.match(marking, {
            onNone: () => null,
            onSome: ({ notebook, subjectId, current }) => (
              <View style={styles.examSubject}>
                {ExamSubjectChoice === PillChoice ? null : (
                  <Heading
                    variant="title3"
                    weight="black"
                    accessibilityRole="header"
                    aria-level={2}
                  >
                    Prüfungsfach
                  </Heading>
                )}
                <ExamSubjectChoice
                  label="Prüfungsfach"
                  options={examSubjects}
                  value={Option.some(current)}
                  onChange={(value) =>
                    mark({ notebook, subjectId, examSubject: value === 0 ? null : value })
                  }
                />
                <Text variant="footnote" style={{ color: color.inkSoft }}>
                  P1 und P2 zählen im Semesterschnitt und im Abitur doppelt.
                </Text>
              </View>
            ),
          })}
        </View>
      )}
    </HeroScreen>
  );
}

/** The choice's value for a course's mark: 0 for none. */
const markOf = (examSubject: GradeRules.ExamSubject | undefined): GradeRules.ExamSubject | 0 =>
  examSubject ?? 0;

const examSubjects: ReadonlyArray<{
  readonly value: GradeRules.ExamSubject | 0;
  readonly label: string;
}> = [
  { value: 0, label: "Nein" },
  ...GradeRules.ExamSubject.literals.map((each) => ({
    value: each,
    label: GradeText.examSubject(each),
  })),
];

const styles = StyleSheet.create({
  content: { gap: Tokens.space.xl },
  action: { alignItems: "flex-start", marginTop: Tokens.space.sm },
  examSubject: { gap: Tokens.space.sm },
});

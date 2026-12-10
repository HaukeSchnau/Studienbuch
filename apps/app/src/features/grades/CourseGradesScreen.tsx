import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { GradeRules } from "@stu/core";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { ExamList, GradeList, StandTiles } from "@stu/domain-ui/grade/CourseGrades";
import { SubjectMarker } from "@stu/domain-ui/subject/SubjectMarker";
import { Button } from "@stu/ui/Button";
import { PillChoice } from "@stu/ui/PillChoice";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeNotice, locked } from "./GradeNotice.tsx";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

/**
 * A course's grades in one term, one level below Noten (D83): its Stand, its Mitarbeit and its
 * Klausuren's mean on top, then every grade newest first, and "Note eintragen". A grade opens the
 * sheet to correct or delete it.
 */
export function CourseGradesScreen() {
  const { courseId, halbjahr } = useLocalSearchParams<{ courseId: string; halbjahr?: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Noten" back={GradesRoutes.tab} />,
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

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { today, offline, reading } = status.value;
  const books = Option.match(reading, { onNone: () => [], onSome: Gradebook.terms });
  const term = Gradebook.shown(books, today, termId);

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
            subjectId: chosen.subjectId,
            current: markOf(chosen.examSubject),
          })
        : Option.none(),
    ),
  );

  return (
    <HeroScreen
      title={Option.match(course, { onNone: () => "Noten", onSome: (each) => each.subject })}
      underline
      subtitle={Option.getOrUndefined(Option.map(term, (each) => each.name))}
      aside={Option.getOrUndefined(
        Option.map(course, (each) => <SubjectMarker mark={each.mark} size={60} />),
      )}
      back={GradesRoutes.tab}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => <GradeRefusals accountId={accountId} reading={value} />,
      })}
      {status.value.locked ? (
        <GradeNotice title={locked.title} text={locked.text} />
      ) : !status.value.readable ? null : Option.isNone(term) || Option.isNone(course) ? (
        <GradeNotice
          title="Diesen Kurs gibt es hier nicht"
          text="Er ist nicht in deiner Kurswahl für dieses Halbjahr."
          action={
            <View style={styles.action}>
              <Button
                small
                kind="action"
                label="Alle Noten"
                onPress={() => router.replace(GradesRoutes.tab)}
              />
            </View>
          }
        />
      ) : (
        <View style={styles.content}>
          {Option.isSome(scale) ? (
            <StandTiles
              standing={course.value.standing}
              parts={course.value.parts}
              slot={course.value.mark.slot}
              today={today}
            />
          ) : null}
          {course.value.exams.length > 0 ? (
            <ExamList exams={course.value.exams} today={today} />
          ) : null}
          <GradeList
            grades={course.value.entries}
            slot={course.value.mark.slot}
            today={today}
            onOpen={
              Option.isSome(scale)
                ? (id) => router.push(GradesRoutes.edit(courseId, id))
                : undefined
            }
          />
          {Option.isSome(scale) && course.value.chosen ? (
            <Button
              kind="action"
              icon="plus"
              label="Note eintragen"
              onPress={() => router.push(GradesRoutes.add(courseId, term.value.id))}
            />
          ) : null}
          {Option.match(marking, {
            onNone: () => null,
            onSome: ({ notebook, subjectId, current }) => (
              <View style={styles.examSubject}>
                <PillChoice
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
  ...([1, 2, 3, 4, 5] as const).map((each) => ({
    value: each,
    label: GradeText.examSubject(each),
  })),
];

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.lg },
  action: { alignItems: "flex-start", marginTop: Tokens.space.sm },
  examSubject: { gap: Tokens.space.xs },
});

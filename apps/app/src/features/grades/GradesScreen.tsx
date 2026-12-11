import { useAtomValue } from "@effect/atom-react";
import { type CivilTime, Term } from "@stu/core";
import { AbiturCard, type AbiturCardProps } from "@stu/domain-ui/grade/AbiturCard";
import { CourseRows, SchnittCard } from "@stu/domain-ui/grade/GradeOverview";
import { Card } from "@stu/ui/Card";
import { PillChoice } from "@stu/ui/PillChoice";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { locked, Notice } from "../../ui/Notice.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

/**
 * Noten, D83's tab: one term's Semesterschnitt with every course on the scale's line, and the
 * courses with their Mitarbeit, their Klausuren and their Stand. A course opens one level down.
 * The Halbjahr switch shows once the student has chosen courses for more than one term. In the
 * Qualifikationsphase, the Abitur the grades lead to follows the Schnitt.
 */
export function GradesScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Noten" underline />,
    onSome: (accountId) => <AccountGrades accountId={accountId} />,
  });
}

function AccountGrades({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();
  const status = useAtomValue(GradesState.screen(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { today, offline, reading } = status.value;
  const books = Option.match(reading, { onNone: () => [], onSome: Gradebook.terms });
  const term = Term.shown(books, today, halbjahr);

  const abitur = Option.flatMap(reading, (held) =>
    Option.map(Gradebook.abitur(books, held), (projection) => ({
      projection,
      subject: (id: string) =>
        [...held.courses.values()].find((course) => (course.subjectId ?? course.id) === id)
          ?.subject ?? id,
      onExam: Gradebook.examsWritten(books, today)
        ? (subjectId: string) => router.push(GradesRoutes.exam(subjectId))
        : undefined,
    })),
  );

  return (
    <HeroScreen
      title="Noten"
      underline
      subtitle={Option.getOrUndefined(Option.map(term, (each) => each.name))}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => <GradeRefusals accountId={accountId} reading={value} />,
      })}
      {status.value.locked ? (
        <Notice {...locked("Deine Noten")} />
      ) : !status.value.readable ? null : Option.isNone(term) ? (
        <Notice
          title="Noch keine Kurse"
          text="Sobald du deine Kurse gewählt hast, stehen hier deine Noten."
        />
      ) : (
        <View style={styles.content}>
          {books.length > 1 ? (
            <Card padded>
              <PillChoice
                label="Halbjahr"
                options={books.map((each) => ({ value: each.id, label: each.name }))}
                value={Option.some(term.value.id)}
                onChange={(id) => router.setParams({ halbjahr: id })}
              />
            </Card>
          ) : null}
          <TermGrades
            term={term.value}
            abitur={abitur}
            today={today}
            onOpen={(courseId) => router.push(GradesRoutes.course(courseId, term.value.id))}
          />
        </View>
      )}
    </HeroScreen>
  );
}

function TermGrades({
  term,
  abitur,
  today,
  onOpen,
}: {
  readonly term: Gradebook.TermBook;
  readonly abitur: Option.Option<AbiturCardProps>;
  readonly today: CivilTime.PlainDate;
  readonly onOpen: (courseId: string) => void;
}) {
  const { color } = Theme.useTheme();
  const scale = Gradebook.scale(term);
  const estimated = term.courses.some((course) => course.standing._tag === "Estimated");

  const unmarked =
    term.examSubjects && term.courses.every((course) => course.examSubject === undefined);

  return (
    <>
      {Option.match(scale, {
        onNone: () => <Unscaled term={term} />,
        onSome: (each) => (
          <SchnittCard
            scale={each}
            average={term.average}
            courses={term.courses.filter((course) => course.chosen)}
          />
        ),
      })}
      {term.examSubjects
        ? Option.match(abitur, {
            onNone: () => null,
            onSome: (each) => <AbiturCard {...each} />,
          })
        : null}
      <Text
        variant="title3"
        weight="bold"
        accessibilityRole="header"
        aria-level={2}
        style={styles.section}
      >
        Kurse
      </Text>
      <CourseRows courses={term.courses} today={today} onOpen={onOpen} />
      {estimated ? (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          ≈ heißt geschätzt: aus Klausuren und Mitarbeit, bis du eine Gesamtnote einträgst.
        </Text>
      ) : null}
      {unmarked ? (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          Im Semesterschnitt zählt jeder Kurs einfach. Markiere auf der Seite eines Kurses, ob er
          dein P1 oder P2 ist, dann zählen die beiden doppelt.
        </Text>
      ) : null}
    </>
  );
}

/** A term without a scale to enter grades on: a Lernentwicklungsbericht, or rules core lacks. */
function Unscaled({ term }: { readonly term: Gradebook.TermBook }) {
  return Option.isSome(term.rules) ? (
    <Notice
      title="Keine Noten in diesem Halbjahr"
      text={`In Jahrgang ${String(term.gradeLevel)} gibt es Lernentwicklungsberichte statt Noten.`}
    />
  ) : (
    <Notice
      title="Notenregeln fehlen"
      text="Für deine Schule kennt Studienbuch die Notenregeln noch nicht. Sobald sie da sind, kannst du hier Noten eintragen."
    />
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.lg },
  section: { marginTop: Tokens.space.xs },
});

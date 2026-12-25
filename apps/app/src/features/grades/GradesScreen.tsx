import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime, Term } from "@stu/core";
import { AbiturCard, type AbiturCardProps } from "@stu/domain-ui/grade/AbiturCard";
import { CourseRows, SchnittCard } from "@stu/domain-ui/grade/GradeOverview";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { PillChoice } from "@stu/ui/PillChoice";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

/**
 * Noten, D83's tab: one term's Semesterschnitt and its courses with their Stand; a course opens one
 * level down. The Halbjahr switch shows the terms with courses, and as outlines the ended ones
 * without, whose courses the student enters ("Kurse eintragen"). In the Qualifikationsphase, the
 * Abitur the grades lead to follows the Schnitt.
 */
export function GradesScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Noten" />,
    onSome: (accountId) => (
      <FirstScreen.Tab>
        <AccountGrades accountId={accountId} />
      </FirstScreen.Tab>
    ),
  });
}

function AccountGrades({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();
  const status = useAtomValue(GradesState.screen(accountId));
  const startPast = useAtomSet(OnboardingState.pastDraft(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { today, offline, reading } = status.value;
  const books = Option.match(reading, { onNone: () => [], onSome: Gradebook.terms });

  const missing = Option.match(reading, {
    onNone: () => [],
    onSome: (held) => Gradebook.missing(held, books),
  });

  const picked = Arr.findFirst(missing, (each) => each.id === halbjahr);
  const term = Term.shown(books, today, halbjahr);

  // The steps start from the Jahrgang the student had then, as far as Noten knows it.
  const enter = (termId: string, gradeLevel: number) => {
    startPast({ ...OnboardingState.emptyDraft, termId, gradeLevel });
    router.push(GradesRoutes.past(termId));
  };

  // A removed Q-Halbjahr that keeps a grade is a book, but counts nothing until it has courses.
  const lacking = [
    ...missing.filter((each) => each.examSubjects),
    ...books.filter((each) => each.examSubjects && !each.courses.some(({ chosen }) => chosen)),
  ].sort((a, b) => CivilTime.order(a.dates.start, b.dates.start));

  const abitur = Option.flatMap(reading, (held) =>
    Option.map(Gradebook.abitur(books, held), (projection) => ({
      projection,
      subject: (id: string) =>
        [...held.courses.values()].find((course) => (course.subjectId ?? course.id) === id)
          ?.subject ?? id,
      onExam: Gradebook.examsWritten(books, today)
        ? (subjectId: string) => router.push(GradesRoutes.exam(subjectId))
        : undefined,
      missing: Option.getOrUndefined(
        Option.map(Arr.head(lacking), (first) => ({
          names: lacking.map((each) => each.name),
          onEnter: () => enter(first.id, first.gradeLevel),
        })),
      ),
    })),
  );

  const pills = [
    ...books.map((each) => ({ value: each.id, label: each.name, start: each.dates.start })),
    ...missing.map((each) => ({
      value: each.id,
      label: each.name,
      start: each.dates.start,
      outlined: true,
    })),
  ].sort((a, b) => CivilTime.order(a.start, b.start));

  const shown = picked.pipe(Option.orElse(() => term));

  return (
    <HeroScreen
      title="Noten"
      subtitle={shown.pipe(
        Option.map((each) => each.name),
        Option.getOrUndefined,
      )}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => <GradeRefusals accountId={accountId} reading={value} />,
      })}
      {status.value.locked ? (
        <Notice {...locked("Deine Noten")} />
      ) : !status.value.readable || Option.isNone(reading) ? null : Option.isNone(term) ? (
        <Notice
          title="Noch keine Kurse"
          text="Deine Kurse wählst du, sobald sie hier stehen. Danach trägst du hier deine Noten ein."
        />
      ) : (
        <View style={styles.content}>
          {pills.length > 1 ? (
            <Card padded>
              <PillChoice
                label="Halbjahr"
                options={pills}
                value={Option.map(shown, (each) => each.id)}
                onChange={(id) => router.setParams({ halbjahr: id })}
              />
            </Card>
          ) : null}
          {Option.match(picked, {
            onNone: () => (
              <TermGrades
                term={term.value}
                abitur={abitur}
                today={today}
                onOpen={(courseId) => router.push(GradesRoutes.course(courseId, term.value.id))}
                onChange={() => enter(term.value.id, term.value.gradeLevel)}
              />
            ),
            onSome: (each) => (
              <MissingTerm
                forAbitur={each.examSubjects}
                graded={each.graded}
                onEnter={() => enter(each.id, each.gradeLevel)}
              />
            ),
          })}
        </View>
      )}
    </HeroScreen>
  );
}

/** Legacy's empty Halbjahr, for one that ended: its courses go in before its grades. */
function MissingTerm({
  forAbitur,
  graded,
  onEnter,
}: {
  /** A Halbjahr of the Qualifikationsphase, the only ones the Abitur counts. */
  readonly forAbitur: boolean;
  readonly graded: boolean;
  readonly onEnter: () => void;
}) {
  const { color } = Theme.useTheme();

  return (
    <Card padded style={styles.missing}>
      <Text variant="headline" weight="bold" accessibilityRole="header" aria-level={2}>
        Noch keine Kurse in diesem Halbjahr
      </Text>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {forAbitur
          ? "Trag ein, welche Kurse du hattest. Dann kannst du ihre Noten eintragen, und sie zählen fürs Abitur."
          : graded
            ? "Trag ein, welche Kurse du hattest. Dann kannst du ihre Noten eintragen."
            : "Trag ein, welche Kurse du hattest."}
      </Text>
      <Button kind="action" label="Kurse eintragen" block onPress={onEnter} />
    </Card>
  );
}

function TermGrades({
  term,
  abitur,
  today,
  onOpen,
  onChange,
}: {
  readonly term: Gradebook.TermBook;
  readonly abitur: Option.Option<AbiturCardProps>;
  readonly today: CivilTime.PlainDate;
  readonly onOpen: (courseId: string) => void;
  /** "Kurse ändern", for a term whose courses the student entered (`Gradebook.TermBook.editable`). */
  readonly onChange: () => void;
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
      <View style={styles.section}>
        <Text variant="title3" weight="bold" accessibilityRole="header" aria-level={2}>
          Kurse
        </Text>
        {term.editable ? <Link variant="callout" label="Kurse ändern" onPress={onChange} /> : null}
      </View>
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
  section: {
    marginTop: Tokens.space.xs,
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: Tokens.space.md,
  },
  missing: { gap: Tokens.space.md },
});

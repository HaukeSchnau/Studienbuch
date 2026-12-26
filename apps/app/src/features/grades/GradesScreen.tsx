import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime, Term } from "@stu/core";
import {
  abiturFigure,
  AbiturSection,
  type AbiturSectionProps,
} from "@stu/domain-ui/grade/AbiturSection";
import { Figures } from "@stu/domain-ui/grade/Figures";
import { GradeArt } from "@stu/domain-ui/grade/GradeArt";
import { CourseRows } from "@stu/domain-ui/grade/GradeOverview";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { SubjectScale } from "@stu/domain-ui/grade/SubjectScale";
import { Frame } from "@stu/ui/Frame";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { StickerLine } from "../../ui/StickerLine.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";
import { TermSwitch } from "./TermSwitch.tsx";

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

  const books = Option.match(reading, {
    onNone: () => [],
    onSome: (held) => Gradebook.terms(held, today),
  });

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

  const choices = [
    ...books.map((each) => ({ ...each, missing: false })),
    ...missing.map((each) => ({ ...each, missing: true })),
  ].sort((a, b) => CivilTime.order(a.dates.start, b.dates.start));

  const shown = picked.pipe(Option.orElse(() => term));

  return (
    <HeroScreen
      title="Noten"
      // The switch names the Halbjahr where there is more than one.
      subtitle={choices.length > 1 ? undefined : Option.getOrUndefined(shown)?.name}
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
        <StickerLine
          drawing={GradeArt.drawings.Overall}
          text="Deine Kurse wählst du, sobald sie hier stehen."
          more="Danach trägst du hier deine Noten ein."
        />
      ) : (
        <View style={styles.content}>
          {choices.length > 1 ? (
            <TermSwitch
              choices={choices}
              terms={Option.match(reading, { onNone: () => [], onSome: (held) => held.terms })}
              shown={Option.getOrUndefined(shown)?.id}
              onChange={(id) => router.setParams({ halbjahr: id })}
            />
          ) : null}
          {Option.match(picked, {
            onNone: () => (
              <TermGrades
                term={term.value}
                books={books}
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
    <View style={styles.missing}>
      <Heading variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
        Noch keine Kurse in diesem Halbjahr
      </Heading>
      <Text variant="callout" style={{ color: color.inkSoft }}>
        {forAbitur
          ? "Trag ein, welche Kurse du hattest. Dann kannst du ihre Noten eintragen, und sie zählen fürs Abitur."
          : graded
            ? "Trag ein, welche Kurse du hattest. Dann kannst du ihre Noten eintragen."
            : "Trag ein, welche Kurse du hattest."}
      </Text>
      <Button kind="action" label="Kurse eintragen" block onPress={onEnter} />
    </View>
  );
}

function TermGrades({
  term,
  books,
  abitur,
  today,
  onOpen,
  onChange,
}: {
  readonly term: Gradebook.TermBook;
  /** Every Halbjahr with courses, for the scale's range. */
  readonly books: ReadonlyArray<Gradebook.TermBook>;
  readonly abitur: Option.Option<AbiturSectionProps>;
  readonly today: CivilTime.PlainDate;
  readonly onOpen: (courseId: string) => void;
  /** "Kurse ändern", for a term whose courses the student entered (`Gradebook.TermBook.editable`). */
  readonly onChange: () => void;
}) {
  const { color } = Theme.useTheme();
  const wide = Frame.useFrame().width >= Tokens.layout.widePage;
  const large = useLargeFont();
  const scale = Gradebook.scale(term);
  const estimated = term.courses.some((course) => course.standing._tag === "Estimated");
  const projected = Option.filter(abitur, () => term.examSubjects);

  const unmarked =
    term.examSubjects && term.courses.every((course) => course.examSubject === undefined);

  const section = Option.match(projected, {
    onNone: () => null,
    onSome: (each) => <AbiturSection key="abitur" {...each} />,
  });

  const courses = (
    <View key="courses" style={styles.courses}>
      {/* On a phone the rows follow the stickers they name, so they need no title of their own. */}
      {wide || term.editable ? (
        <View style={styles.section}>
          <Text variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
            Kurse
          </Text>
          {term.editable ? (
            <Link variant="callout" label="Kurse ändern" onPress={onChange} />
          ) : null}
        </View>
      ) : null}
      <CourseRows
        scale={scale}
        courses={term.courses}
        today={today}
        year={term.year}
        onOpen={onOpen}
      />
      {estimated ? (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          ≈ heißt geschätzt: aus Klausuren und mündlichen Noten, bis du die Zeugnisnote einträgst.
        </Text>
      ) : null}
      {unmarked ? (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          Im Semesterschnitt zählt jeder Kurs einfach. Markiere auf der Seite eines Kurses, ob er
          dein P1 oder P2 ist, dann zählen die beiden doppelt.
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      {Option.match(scale, {
        onNone: () => <Unscaled term={term} />,
        onSome: (each) => (
          <>
            <Figures
              figures={[
                {
                  label: Option.exists(term.average, ({ estimated: guessed }) => guessed)
                    ? "Schnitt, geschätzt"
                    : "Schnitt",
                  value: Option.map(term.average, (average) => ({
                    text: GradeText.decimal(average.value),
                    approx: average.estimated,
                  })),
                  detail: Option.match(term.average, {
                    onNone: () => "Noch keine Noten",
                    onSome: GradeText.counted,
                  }),
                  tone: "accent",
                },
                ...Option.toArray(
                  Option.flatMap(projected, ({ projection }) => abiturFigure(projection)),
                ),
              ]}
            />
            {/* At large text the stickers would shrink beside their words. The rows say it all. */}
            {large || Option.isNone(term.average) ? null : (
              <SubjectScale
                scale={each}
                average={term.average}
                courses={term.courses.filter((course) => course.chosen)}
                terms={books
                  .filter((book) => Option.contains(Gradebook.scale(book), each))
                  .map((book) => book.courses.filter((course) => course.chosen))}
              />
            )}
          </>
        ),
      })}
      {wide ? [section, courses] : [courses, section]}
    </>
  );
}

/** A term without a scale to enter grades on: a Lernentwicklungsbericht, or rules core lacks. */
function Unscaled({ term }: { readonly term: Gradebook.TermBook }) {
  return (
    <StickerLine
      drawing={GradeArt.drawings.Overall}
      text={
        Option.isSome(term.rules)
          ? `In Jahrgang ${String(term.gradeLevel)} gibt es Lernentwicklungsberichte statt Noten.`
          : "Für deine Schule kennt Studienbuch die Notenregeln noch nicht."
      }
    />
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.xl },
  courses: { gap: Tokens.space.sm },
  section: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: Tokens.space.md,
  },
  missing: { gap: Tokens.space.md },
});

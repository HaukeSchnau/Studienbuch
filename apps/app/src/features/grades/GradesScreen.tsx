import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime, Term } from "@stu/core";
import {
  abiturFigure,
  AbiturSection,
  type AbiturSectionProps,
} from "@stu/domain-ui/grade/AbiturSection";
import { FirstGrades } from "@stu/domain-ui/grade/FirstGrades";
import { Figures } from "@stu/domain-ui/grade/Figures";
import { GradeArt } from "@stu/domain-ui/grade/GradeArt";
import { CourseRows, inOrder } from "@stu/domain-ui/grade/GradeOverview";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { Subject, SubjectScale } from "@stu/domain-ui/grade/SubjectScale";
import { useStickerPlaces } from "@stu/domain-ui/grade/useStickerPlaces";
import { Frame } from "@stu/ui/Frame";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Heading } from "@stu/ui/Heading";
import { Pages } from "@stu/ui/Pages";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { useInFront } from "../../ui/navigation/useInFront.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { SecondHead, type SecondHeadProps } from "../../ui/SecondHead.tsx";
import { StickerLine } from "../../ui/StickerLine.tsx";
import { SecondPage } from "../../ui/SecondPage.tsx";
import { TwoPages, usePages } from "../../ui/TwoPages.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeRefusals } from "./GradeRefusals.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";
import { TermSwitch } from "./TermSwitch.tsx";
import { useChosenCourse } from "./useChosenCourse.ts";
import { type CoursePageInput, useCoursePage } from "./useCoursePage.tsx";

/**
 * Noten, D83's tab: one term's Semesterschnitt and its courses with their Stand; a course opens one
 * level down. The Halbjahr switch shows the terms with courses, and as outlines the ended ones
 * without, whose courses the student enters ("Kurse eintragen"). In the Qualifikationsphase, the
 * Abitur the grades lead to follows the Schnitt. Where two pages fit, the chosen course stands beside.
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
  const status = useAtomValue(GradesState.screen(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);
  const arrangement = usePages();

  return Option.match(status, {
    // On the half it has beside a course. Only a Halbjahr without any grade takes the whole page.
    onNone: () => (
      <TwoPages
        arrangement={arrangement}
        onTouch={() => {}}
        first={<HeroScreen title="Noten" refresh={refresh} />}
        second={null}
      />
    ),
    onSome: (screen) => <Grades accountId={accountId} screen={screen} />,
  });
}

/** The Halbjahr, and where two pages fit one of its courses with it. */
function Grades({
  accountId,
  screen,
}: {
  readonly accountId: string;
  readonly screen: GradesState.Screen;
}) {
  const router = useRouter();
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();
  const startPast = useAtomSet(OnboardingState.pastDraft(accountId));
  const refresh = DeviceStatus.useRefresh(accountId);
  const frame = Frame.useFrame();
  const pages = usePages();
  const { today, offline, reading } = screen;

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

  // Without any grade the Halbjahr shows its first page, whole, until the student turns to a course.
  const isFirst = Option.exists(
    term,
    (each) => Option.isSome(Gradebook.scale(each)) && Gradebook.isUngraded(each),
  );

  // What says why there is no course takes the whole page.
  const courses =
    !screen.readable || Option.isSome(picked)
      ? []
      : Option.match(term, {
          onNone: () => [],
          onSome: (each) => inOrder(Gradebook.scale(each), each.courses),
        });

  const termId = Option.getOrUndefined(term)?.id;
  const { chosen, focuses, choose, touch } = useChosenCourse(courses, books, termId, !isFirst);
  const arrangement = chosen === undefined ? "One" : pages;
  const both = arrangement !== "One";
  const low = arrangement === "Below";

  // Above the course it has more room than a phone, once its page is wider than one.
  const above =
    arrangement === "Beside" &&
    Pages.split(frame, arrangement).second.width >= Tokens.layout.dialogWidth;

  const scale = Option.match(term, {
    onNone: () => null,
    onSome: (each) => (
      <TermScale term={each} books={books} chosen={both ? chosen : undefined} onPress={choose} />
    ),
  });

  const termSwitch =
    choices.length > 1 ? (
      <TermSwitch
        choices={choices}
        terms={Option.match(reading, { onNone: () => [], onSome: (held) => held.terms })}
        shown={Option.getOrUndefined(shown)?.id}
        onChange={(id) => {
          const next = books.find((book) => book.id === id);

          // An empty curve beside a Halbjahr's first page would say it twice.
          router.setParams({
            halbjahr: id,
            ...(next !== undefined && Gradebook.isUngraded(next)
              ? { [GradesRoutes.param]: undefined, ansicht: undefined }
              : null),
          });
        }}
      />
    ) : null;

  // On a page of half a window's height the switch shares the title's line.
  const beside = low && choices.length <= inLine;

  const first = (
    <HeroScreen
      title="Noten"
      aside={beside ? <View style={styles.switch}>{termSwitch}</View> : undefined}
      // The switch names the Halbjahr where there is more than one.
      subtitle={choices.length > 1 ? undefined : Option.getOrUndefined(shown)?.name}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => <GradeRefusals accountId={accountId} reading={value} />,
      })}
      {screen.locked ? (
        <Notice {...locked("Deine Noten")} />
      ) : !screen.readable || Option.isNone(reading) ? null : Option.isNone(term) ? (
        <StickerLine
          drawing={GradeArt.drawings.Overall}
          text="Deine Kurse wählst du, sobald sie hier stehen."
          more="Danach trägst du hier deine Noten ein."
        />
      ) : (
        <View style={styles.content}>
          {beside ? null : termSwitch}
          {Option.match(picked, {
            onNone: () => (
              <TermGrades
                term={term.value}
                scale={above ? null : scale}
                low={low}
                chosen={both ? chosen : undefined}
                abitur={abitur}
                today={today}
                first={
                  isFirst ? { ever: books.some((book) => !Gradebook.isUngraded(book)) } : undefined
                }
                onOpen={(courseId) => {
                  if (pages !== "One") choose(courseId);
                  else router.push(GradesRoutes.course(courseId, term.value.id));
                }}
                onEnter={(courseId) =>
                  router.push(
                    courseId === undefined
                      ? GradesRoutes.addAny(term.value.id)
                      : GradesRoutes.add(courseId, term.value.id),
                  )
                }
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

  return (
    <TwoPages
      arrangement={arrangement}
      sheet
      onTouch={touch}
      first={first}
      second={
        chosen === undefined ? null : (
          <SecondPage arrangement={arrangement} sheet above={above ? scale : undefined}>
            <View style={styles.second}>
              <CourseBeside
                key={chosen}
                accountId={accountId}
                courseId={chosen}
                termId={termId}
                screen={screen}
                focuses={focuses}
              />
            </View>
          </SecondPage>
        )
      }
    />
  );
}

/** The chosen course on the second page. */
function CourseBeside({ focuses, ...input }: CoursePageInput & Pick<SecondHeadProps, "focuses">) {
  // Half of a phone that opens, where half of a tablet has room for the whole curve.
  const low = Frame.useFrame().height < 540;
  const { course, term, content, action } = useCoursePage({ ...input, low });

  return Option.match(course, {
    onNone: () => null,
    onSome: ({ subject, mark }) => (
      <View style={low ? styles.close : styles.course}>
        <SecondHead
          leading={
            <View aria-hidden>
              <Subject mark={mark} size={low ? 56 : 64} />
            </View>
          }
          title={subject}
          subtitle={Option.getOrUndefined(term)?.name}
          action={action}
          focuses={focuses}
        />
        {content}
      </View>
    ),
  });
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

/** Every course on its scale, nothing where the Halbjahr has no scale or no grade yet. */
function TermScale({
  term,
  books,
  chosen,
  onPress,
}: {
  readonly term: Gradebook.TermBook;
  /** Every Halbjahr with courses, for the scale's range. */
  readonly books: ReadonlyArray<Gradebook.TermBook>;
  /** The course beside the list, whose stickers can then be pressed. */
  readonly chosen: string | undefined;
  readonly onPress: (courseId: string) => void;
}) {
  const large = useLargeFont();

  // At large text the stickers would shrink beside their words. The rows say it all.
  if (large || Option.isNone(term.average)) return null;

  return Option.match(Gradebook.scale(term), {
    onNone: () => null,
    onSome: (scale) => (
      <SubjectScale
        scale={scale}
        average={term.average}
        courses={term.courses.filter((course) => course.chosen)}
        terms={books
          .filter((book) => Option.contains(Gradebook.scale(book), scale))
          .map((book) => book.courses.filter((course) => course.chosen))}
        chosen={chosen}
        onPress={chosen === undefined ? undefined : onPress}
      />
    ),
  });
}

function TermGrades({
  term,
  scale: drawn,
  low,
  chosen,
  abitur,
  today,
  first,
  onOpen,
  onEnter,
  onChange,
}: {
  readonly term: Gradebook.TermBook;
  /** `TermScale`, unless it stands above the course. */
  readonly scale: ReactNode;
  /** The page is as low as half a window, so the numbers stand beside the scale. */
  readonly low: boolean;
  /** The course beside the list. */
  readonly chosen: string | undefined;
  readonly abitur: Option.Option<AbiturSectionProps>;
  readonly today: CivilTime.PlainDate;
  /** The Halbjahr has no grade yet. `ever`: another one has. */
  readonly first: { readonly ever: boolean } | undefined;
  readonly onOpen: (courseId: string) => void;
  /** The sheet for a grade of the course, or of one still to pick. */
  readonly onEnter: (courseId: string | undefined) => void;
  /** "Kurse ändern", for a term whose courses the student entered (`Gradebook.TermBook.editable`). */
  readonly onChange: () => void;
}) {
  const { color } = Theme.useTheme();
  // On a page of its own that is wide and low, as on a phone held sideways in the browser.
  const { width } = Frame.useFrame();
  const wide = chosen === undefined && width >= Tokens.layout.widePage;
  const visible = useInFront();

  const places = useStickerPlaces({
    termId: term.id,
    width,
    lands: first === undefined && visible,
  });

  const scale = Gradebook.scale(term);
  const estimated = term.courses.some((course) => course.standing._tag === "Estimated");
  const projected = Option.filter(abitur, () => term.examSubjects);

  const unmarked =
    term.examSubjects && term.courses.every((course) => course.examSubject === undefined);

  const section = Option.match(projected, {
    onNone: () => null,
    onSome: (each) => <AbiturSection key="abitur" {...each} />,
  });

  const change = term.editable ? (
    <Link variant="callout" label="Kurse ändern" onPress={onChange} />
  ) : null;

  if (first !== undefined) {
    const marks = Option.exists(projected, ({ projection }) => projection._tag === "Unmarked");

    return (
      <>
        <FirstGrades
          first={!first.ever}
          courses={term.courses}
          today={today}
          year={term.year}
          onEnter={() => {
            places.remember();
            onEnter(undefined);
          }}
          onCourse={(courseId) => {
            places.remember();

            // Only a course's page has its Prüfungsfach.
            if (term.examSubjects) onOpen(courseId);
            else onEnter(courseId);
          }}
          hold={places.hold}
          action={change}
        />
        {/* Before any grade it would only list what is missing. */}
        {first.ever || marks ? section : null}
      </>
    );
  }

  const figures = (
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
        ...Option.toArray(Option.flatMap(projected, ({ projection }) => abiturFigure(projection))),
      ]}
    />
  );

  const courses = (
    <View key="courses" style={styles.courses}>
      {/* On a phone the rows follow the stickers they name, so they need no title of their own. */}
      {wide || term.editable ? (
        <View style={styles.section}>
          <Text variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
            Kurse
          </Text>
          {change}
        </View>
      ) : null}
      <CourseRows
        scale={scale}
        courses={term.courses}
        today={today}
        year={term.year}
        onOpen={onOpen}
        chosen={chosen}
        landing={{ of: places.of, had: places.had, visible }}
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
        onSome: () =>
          low ? (
            <View style={styles.beside}>
              <View style={styles.figures}>{figures}</View>
              <View style={styles.scale}>{drawn}</View>
            </View>
          ) : (
            <>
              {figures}
              {drawn}
            </>
          ),
      })}
      {wide ? [section, courses] : [courses, section]}
    </>
  );
}

/** So many Halbjahre leave room for "12.1" beside the title. */
const inLine = 4;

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
  content: { gap: Tokens.space.xl },
  // A phone's column, in the middle of a page that is wider.
  second: {
    width: "100%",
    maxWidth: Tokens.layout.contentMaxWidth,
    alignSelf: "center",
    gap: Tokens.space.lg,
  },
  course: { gap: Tokens.space.lg },
  close: { gap: Tokens.space.md },
  switch: { width: 260 },
  beside: { flexDirection: "row", alignItems: "flex-end", gap: Tokens.space.xl },
  figures: { maxWidth: "45%" },
  scale: { flex: 1 },
  courses: { gap: Tokens.space.sm },
  section: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: Tokens.space.md,
  },
  missing: { gap: Tokens.space.md },
});

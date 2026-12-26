import { Press } from "@stu/ui/Press";
import { Abitur } from "@stu/core";
import { Fold } from "@stu/ui/Fold";
import { Icon } from "@stu/ui/Icon";
import { Link } from "@stu/ui/Link";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import type { Figure } from "./Figures.tsx";
import { GradeText } from "./GradeText.ts";
import { useUnfolded } from "./useUnfolded.ts";

export interface AbiturSectionProps {
  readonly projection: Abitur.Projection;
  /** A subject's name by its id, for the Prüfungsfächer. */
  readonly subject: (id: string) => string;
  /**
   * Opens the sheet that enters the exam result of the subject with this id. Given in Jahrgang 13,
   * where the card lists the five exams.
   */
  readonly onExam?: ((subjectId: string) => void) | undefined;
  /**
   * The Halbjahre of the Qualifikationsphase without courses, by name, and the way to enter them.
   * Given while one is missing, so the card says what Block I still lacks.
   */
  readonly missing?:
    | { readonly names: ReadonlyArray<string>; readonly onEnter: () => void }
    | undefined;
}

/** "Chemie (P4) und ein Kurs außer deinen Prüfungsfächern" */
const listed = (items: ReadonlyArray<string>) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} und ${items.at(-1) ?? ""}`;

/** What each rule of § 15 says is broken, with the count of results Block I holds. */
const shortfalls: Record<Abitur.Shortfall, (counted: number) => string> = {
  ZeroPoints: () => "Ein Ergebnis hat 0 Punkte.",
  BelowFive: (counted) =>
    `Mehr als ${String(Abitur.belowFiveAllowed(counted))} von ${String(counted)} Ergebnissen liegen unter 5 Punkten.`,
  FirstThreeBelowFive: () => "Weniger als 9 Ergebnisse in P1 bis P3 haben 5 Punkte oder mehr.",
  BlockI: () => "Block I hat weniger als 200 Punkte.",
  ExamsBelowFive: () => "Weniger als drei Prüfungen haben 5 Punkte oder mehr.",
  BlockII: () => "Block II hat weniger als 100 Punkte.",
  MoreThan36: () =>
    "Mit diesen Prüfungsfächern verlangt Anlage 3 mehr als die 36 Ergebnisse, die zählen dürfen.",
};

/** Where Anlage 3 asks for results: "Es fehlen 2 Halbjahre im Seminarfach." */
const requirements: Record<Abitur.Requirement, string> = {
  German: "in Deutsch",
  Language: "in einer Fremdsprache",
  SecondLanguage: "in einer zweiten Fremdsprache",
  Arts: "in Kunst, Musik oder Darstellendem Spiel",
  SecondArts: "in einem zweiten Fach aus Kunst, Musik und Darstellendem Spiel",
  Politics: "in Politik-Wirtschaft",
  History: "in Geschichte",
  Religion: "in Religion, Werte und Normen oder Philosophie",
  Mathematics: "in Mathematik",
  Science: "in einer Naturwissenschaft",
  SecondScience: "in einer zweiten Naturwissenschaft oder Informatik",
  Seminar: "im Seminarfach",
  Further: "in einer weiteren Fremdsprache, Naturwissenschaft oder Informatik",
};

const schwerpunkte: Record<Abitur.Schwerpunkt, string> = {
  Languages: "sprachlichen",
  Arts: "musisch-künstlerischen",
  SocialSciences: "gesellschaftswissenschaftlichen",
  Sciences: "mathematisch-naturwissenschaftlichen",
  Sport: "sportlichen",
};

/** "2,3" from a Durchschnittsnote in tenths. */
const grade = (tenths: number) => `${String(Math.floor(tenths / 10))},${String(tenths % 10)}`;

/**
 * The Abitur's number for the top of Noten (`Figures`): the projected Durchschnittsnote, or a dash
 * where the exams would fail. None before the projection has what it needs.
 */
export const abiturFigure = (projection: Abitur.Projection): Option.Option<Figure> =>
  projection._tag === "Projected"
    ? Option.some({
        label: Option.isSome(projection.grade)
          ? "Abitur, hochgerechnet"
          : "Reicht so noch nicht fürs Abitur.",
        value: Option.map(projection.grade, (tenths) => ({ text: grade(tenths), approx: true })),
        tone: Option.isSome(projection.grade) ? "ink" : "warning",
      })
    : Option.none();

/**
 * Where the student's grades lead in the Abitur (`Abitur.project`): the Durchschnittsnote with its
 * two blocks, the rules a weak result breaks, and what the projection leaves out. Before that, what
 * it still needs.
 */
export function AbiturSection({
  projection,
  subject,
  onExam,
  missing: lacking,
}: AbiturSectionProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.section}>
      <Heading variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
        Abitur
      </Heading>
      {Abitur.Projection.$match(projection, {
        Unmarked: ({ missing, exams }) => (
          <>
            <Text variant="callout" style={{ color: color.inkSoft }}>
              {`Markiere deine fünf Prüfungsfächer, dann rechnet Studienbuch hoch, zu welchem Abitur deine Noten führen. Das geht auf der Seite jedes Kurses. Noch offen: ${listed(missing.map(GradeText.examSubject))}.`}
            </Text>
            <Missing missing={lacking} />
            <Exams exams={exams} subject={subject} onExam={onExam} />
          </>
        ),
        Waiting: ({ subjects, required, others, exams, gaps }) => {
          const items = [
            ...subjects.map(
              (each) => `${subject(each.subject)} (${GradeText.examSubject(each.examSubject)})`,
            ),
            ...required.map(subject),
            ...(others ? ["ein Kurs außer deinen Prüfungsfächern"] : []),
          ];

          return (
            <>
              <Text variant="callout" style={{ color: color.inkSoft }}>
                {`Sobald ${listed(items)} einen Stand ${items.length === 1 ? "hat" : "haben"}, rechnet Studienbuch hoch, zu welchem Abitur deine Noten führen.`}
              </Text>
              <Missing missing={lacking} />
              <Exams exams={exams} subject={subject} onExam={onExam} />
              <Failing failing={gaps.map((each) => gapLine(each, subject))} />
            </>
          );
        },
        Projected: (each) => (
          <Projected {...each} subject={subject} onExam={onExam} missing={lacking} />
        ),
      })}
    </View>
  );
}

/** "≈ 10,5" for an estimate, "11" for an entered result, "–" without either. */
const examPoints = (exam: Abitur.Exam) =>
  Option.match(exam.points, {
    onNone: () => "–",
    onSome: (points) => `${exam.estimated ? "≈ " : ""}${GradeText.decimal(points)}`,
  });

/** Where Block II's points come from. */
const examsDetail = (exams: ReadonlyArray<Abitur.Exam>) => {
  const entered = exams.filter((each) => !each.estimated).length;

  return entered === 0
    ? "Prüfungen geschätzt aus dem Stand"
    : entered === exams.length
      ? "aus deinen Prüfungsergebnissen"
      : `${String(entered)} von ${String(exams.length)} Prüfungen eingetragen`;
};

/** What the selection takes for granted, and why the student should know. */
const assumptions: Record<Abitur.Assumption, string> = {
  Facharbeit:
    "Im Seminarfach zählen deine besten Halbjahre. Hast du die Facharbeit in einem anderen geschrieben, zählt dieses statt des schwächsten.",
  Sportarten:
    "Mehr als ein Halbjahr Sport zählt nur aus zwei Sportarten, darunter einer Individualsportart.",
  NewLanguage:
    "Musstest du in Jahrgang 11 eine Fremdsprache neu beginnen, müssen 2 Halbjahre davon zählen, auch wenn sie schwächer sind.",
};

/** What the projection counted, and where it can't be sure. */
const counting = ({
  schwerpunkt,
  assumptions: taken,
  unchecked,
  subject,
}: Pick<Projection, "schwerpunkt" | "assumptions" | "unchecked"> &
  Pick<AbiturSectionProps, "subject">) =>
  [
    `Gezählt sind alle Halbjahre deiner Prüfungsfächer, P1 und P2 doppelt, was Anlage 3${Option.match(
      schwerpunkt,
      { onNone: () => "", onSome: (each) => ` im ${schwerpunkte[each]} Schwerpunkt` },
    )} verlangt, und deine besten weiteren Ergebnisse. Ein Halbjahr, das noch fehlt, zählt mit deinem bisherigen Schnitt im Fach.`,
    ...taken.map((each) => assumptions[each]),
    ...(unchecked.length > 0
      ? [
          `Bei ${listed(unchecked.map(subject))} weiß Studienbuch nicht, welche Art Fach ${unchecked.length === 1 ? "es ist" : "sie sind"}, daher prüft es Anlage 3 nur zum Teil.`,
        ]
      : Option.isNone(schwerpunkt)
        ? [
            "P1 und P2 ergeben keinen Schwerpunkt, daher prüft Studienbuch nur, was Anlage 3 in jedem verlangt.",
          ]
        : []),
  ].join(" ");

type Projection = Extract<Abitur.Projection, { readonly _tag: "Projected" }>;

function Projected({
  blockI,
  blockII,
  exams,
  total,
  shortfalls: broken,
  unmet,
  gaps,
  counted,
  halbjahre,
  schwerpunkt,
  assumptions: taken,
  unchecked,
  subject,
  onExam,
  missing: lacking,
}: Projection & Pick<AbiturSectionProps, "subject" | "onExam" | "missing">) {
  const { color } = Theme.useTheme();

  const failing = [
    ...gaps.map((each) => gapLine(each, subject)),
    ...unmet.map(({ requirement, missing }) =>
      [
        missing === 1
          ? `Es fehlt 1 Halbjahr ${requirements[requirement]}.`
          : `Es fehlen ${String(missing)} Halbjahre ${requirements[requirement]}.`,
        // Anlage 3 footnote 5.
        ...(requirement === "Religion"
          ? [
              "Wird deine Religion nicht unterrichtet und hast du weder Werte und Normen noch Philosophie, zählen stattdessen 2 aufeinanderfolgende Halbjahre eines weiteren gesellschaftswissenschaftlichen Fachs außer deinen Prüfungsfächern.",
            ]
          : []),
      ].join(" "),
    ),
    ...broken.map((each) => shortfalls[each](counted)),
  ];

  return (
    <>
      <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
        {`≈ ${String(total)} von 900 Punkten`}
      </Text>
      <View style={[styles.blocks, { borderColor: color.rule }]}>
        <Block
          name="Block I"
          text={`${blockI.estimated ? "≈ " : ""}${String(blockI.points)} von 600`}
          detail={`${String(counted)} Ergebnisse aus ${String(halbjahre)} von 4 Halbjahren`}
        />
        <Block
          name="Block II"
          text={`${blockII.estimated ? "≈ " : ""}${String(blockII.points)} von 300`}
          detail={examsDetail(exams)}
        />
      </View>
      <Missing missing={lacking} />
      <Exams exams={exams} subject={subject} onExam={onExam} />
      <Failing failing={failing} />
      <Counting text={counting({ schwerpunkt, assumptions: taken, unchecked, subject })} />
    </>
  );
}

/** "So wird gerechnet", which folds out what the projection counted. */
function Counting({ text }: { readonly text: string }) {
  const { color } = Theme.useTheme();
  const { open, toggle } = useUnfolded();

  return (
    <View>
      <Press
        accessibilityRole="button"
        aria-expanded={open}
        onPress={toggle}
        style={({ pressed }) => [styles.unfold, pressed ? styles.pressed : null]}
      >
        <Icon name="info" color={color.inkSoft} size={20} />
        <Text variant="subhead" weight="heavy" style={[styles.shrinks, { color: color.inkSoft }]}>
          So wird gerechnet
        </Text>
      </Press>
      {open ? (
        <Fold arrives open>
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {text}
          </Text>
        </Fold>
      ) : null}
    </View>
  );
}

/** "Chemie (P2) fehlt im 1. Halbjahr 2025/26." */
const gapLine = (gap: Abitur.Gap, subject: AbiturSectionProps["subject"]) =>
  `${subject(gap.subject)} (${GradeText.examSubject(gap.examSubject)}) fehlt ${listed(gap.halbjahre.map((name) => `im ${name}`))}.`;

/** Why the Abitur would fail, one line each, or nothing. */
function Failing({ failing }: { readonly failing: ReadonlyArray<string> }) {
  const { color } = Theme.useTheme();

  return failing.length === 0 ? null : (
    <View style={styles.broken}>
      <Text variant="callout" weight="semibold" style={{ color: color.warning }}>
        Daran liegt es:
      </Text>
      {failing.map((each) => (
        <Text key={each} variant="callout" style={{ color: color.warning }}>
          {each}
        </Text>
      ))}
    </View>
  );
}

/** "1. Halbjahr 2025/26 fehlt.", with the way to enter its courses. */
function Missing({ missing }: Pick<AbiturSectionProps, "missing">) {
  const { color } = Theme.useTheme();

  return missing === undefined || missing.names.length === 0 ? null : (
    <View style={[styles.missing, { backgroundColor: color.warningTint }]}>
      <Text variant="callout">
        {`${listed(missing.names)} ${missing.names.length === 1 ? "fehlt" : "fehlen"}.`}
      </Text>
      <Link variant="callout" label="Kurse eintragen" onPress={missing.onEnter} />
    </View>
  );
}

/** The marked Prüfungsfächer's exams, each opening its result's sheet, where `onExam` is given. */
function Exams({
  exams,
  subject,
  onExam,
}: { readonly exams: ReadonlyArray<Abitur.Exam> } & Pick<
  AbiturSectionProps,
  "subject" | "onExam"
>) {
  return onExam === undefined || exams.length === 0 ? null : (
    <View>
      {exams.map((exam) => (
        <ExamRow
          key={exam.examSubject}
          exam={exam}
          name={subject(exam.subject)}
          onPress={() => onExam(exam.subject)}
        />
      ))}
    </View>
  );
}

function ExamRow({
  exam,
  name,
  onPress,
}: {
  readonly exam: Abitur.Exam;
  readonly name: string;
  readonly onPress: () => void;
}) {
  const { color } = Theme.useTheme();
  const mark = GradeText.examSubject(exam.examSubject);

  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${name}, Prüfungsfach ${mark}, ${Option.match(exam.points, {
        onNone: () => "noch nicht eingetragen",
        onSome: (points) =>
          exam.estimated
            ? `noch nicht eingetragen, geschätzt ungefähr ${GradeText.decimal(points)}`
            : `Ergebnis ${GradeText.decimal(points)} Punkte`,
      })}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.exam,
        { borderColor: color.rule },
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.shrink}>
        <Text variant="headline" weight="heavy">
          {name}
        </Text>
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {mark}
        </Text>
      </View>
      <Text
        variant="headline"
        weight="heavy"
        style={[styles.points, exam.estimated ? { color: color.inkSoft } : null]}
      >
        {examPoints(exam)}
      </Text>
      <Icon name="edit" color={color.inkSoft} size={20} />
    </Press>
  );
}

function Block({
  name,
  text,
  detail,
}: {
  readonly name: string;
  readonly text: string;
  readonly detail: string;
}) {
  const { color } = Theme.useTheme();
  // Beside the points, a word of the detail would break in the middle.
  const large = useLargeFont();

  return (
    <View style={large ? null : styles.block}>
      <View style={large ? null : styles.shrink}>
        <Text variant="headline" weight="heavy">
          {name}
        </Text>
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {detail}
        </Text>
      </View>
      <Text variant="headline" weight="heavy" style={styles.points}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Tokens.space.md },
  shrink: { flex: 1, gap: Tokens.space.xxs },
  blocks: { borderTopWidth: 1, paddingTop: Tokens.space.sm, gap: Tokens.space.sm },
  block: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  unfold: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Tokens.space.sm,
    minHeight: Tokens.layout.minTarget,
    cursor: "pointer",
  },
  shrinks: { flexShrink: 1 },
  points: { fontVariant: ["tabular-nums"] },
  broken: { gap: Tokens.space.xxs },
  missing: {
    alignItems: "flex-start",
    gap: Tokens.space.xxs,
    borderRadius: Tokens.radius.cell,
    padding: Tokens.space.sm,
  },
  exam: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    minHeight: Tokens.layout.minTarget,
    borderTopWidth: 1,
    paddingTop: Tokens.space.xs,
    paddingBottom: Tokens.space.sm,
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
});

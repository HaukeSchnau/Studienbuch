import { DoneList } from "@stu/domain-ui/absence/AbsenceBoard";
import { AbsenceGlance } from "@stu/domain-ui/absence/AbsenceGlance";
import { AbsenceSlip, type Slip } from "@stu/domain-ui/absence/AbsenceSlip";
import { CourseFigures, GradeList } from "@stu/domain-ui/grade/CourseGrades";
import { GradeCurve } from "@stu/domain-ui/grade/GradeCurve";
import { Subject } from "@stu/domain-ui/grade/SubjectScale";
import { HomeworkPanel } from "@stu/domain-ui/homework/HomeworkPanel";
import { LessonSticker } from "@stu/domain-ui/subject/LessonSticker";
import type { DayLine } from "@stu/domain-ui/timetable/DayLine";
import { DayWave } from "@stu/domain-ui/timetable/DayWave";
import { LessonSheet } from "@stu/domain-ui/timetable/LessonSheet";
import { WeekGrid } from "@stu/domain-ui/timetable/WeekGrid";
import { PageBar } from "@stu/ui/PageBar";
import { PageHeader, type PageHeaderProps } from "@stu/ui/PageHeader";
import { Pill } from "@stu/ui/Pill";
import { ProfileButton } from "@stu/ui/ProfileButton";
import { Frame } from "@stu/ui/Frame";
import { Segments } from "@stu/ui/Segments";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { WaveHero } from "@stu/ui/WaveHero";
import * as Option from "effect/Option";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Demo } from "./Demo.ts";

// The app's screens as the landing page shows them: the components with demo data, laid out the
// way variant B lays them out on a 390-point phone, under the status bar the phone frame draws.

/** How wide the phones are, in points. */
export const phone = 390;

const phoneFrame = { width: phone, height: 844 };

function PhoneScreen({ children }: { children: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <Pictured>
      <View style={[styles.screen, { backgroundColor: color.canvas }]}>{children}</View>
    </Pictured>
  );
}

/** Tells what is inside that it is drawn on a phone, not in the window. */
export const Pictured = ({ children }: { children: ReactNode }) => (
  <Frame.Provider value={phoneFrame}>
    <Frame.Pictured value>{children}</Frame.Pictured>
  </Frame.Provider>
);

const PhonePage = (props: Omit<PageHeaderProps, "top">) => (
  <PhoneScreen>
    <PageHeader top={58} {...props} />
  </PhoneScreen>
);

/**
 * The Übersicht: the day on its wave, the open absence and the homework, as far as the phone reaches.
 * The wave can be dragged and a lesson opens its sheet; the rest is for looking only.
 */
export function TodayScreen({ signed, onOpen }: { signed: number; onOpen: (id: string) => void }) {
  const { color } = Theme.useTheme();
  const board = Demo.board(signed);

  return (
    <PhoneScreen>
      <DayHero day={Demo.today} onOpen={onOpen}>
        <View style={styles.still}>
          <AbsenceGlance
            board={board}
            today={Demo.date}
            // The stamp lands on the card further down the page, so here it lands no more.
            visible={false}
            reader={false}
            landed={board.done.length}
            onStamp={nothing}
            onAdd={nothing}
            onAll={nothing}
            onOpen={nothing}
            onSign={nothing}
            onSettle={nothing}
          />
        </View>
      </DayHero>
      <View style={[styles.panel, styles.still, { backgroundColor: color.canvas }]}>
        <HomeworkPanel
          homework={Demo.homework}
          today={Demo.date}
          evening={false}
          onToggle={nothing}
          onFeel={nothing}
          seen={seen}
          onOpen={nothing}
          onAll={nothing}
          onAdd={nothing}
          style={styles.grow}
        />
      </View>
    </PhoneScreen>
  );
}

/** The top of the Übersicht before school, with what changed today. */
export const MorningScreen = () => (
  <PhoneScreen>
    <DayHero day={Demo.morning} onOpen={nothing} />
  </PhoneScreen>
);

const DayHero = ({
  day,
  onOpen,
  children,
}: {
  day: DayLine.Day;
  onOpen: (id: string) => void;
  children?: ReactNode;
}) => (
  <WaveHero
    title={`Moin, ${Demo.student}!`}
    top={62}
    aside={
      <View style={styles.still}>
        <ProfileButton initials={Demo.student.slice(0, 1)} onPress={nothing} />
      </View>
    }
    wave={<DayWave day={day} onOpen={onOpen} />}
  >
    {children}
  </WaveHero>
);

const nothing = () => undefined;

/** A visitor with no screen reader in front of the phone: the page hides its phones from one. */
const seen = { visible: true, reader: false };

/**
 * A lesson's sheet over the Übersicht, as `HeadedSheet` lays it in the app. Its cross and the day
 * beside it close it; the rest is for looking only.
 */
export function LessonOver({
  sheet: { lesson, homework },
  open,
  onClose,
}: {
  sheet: Demo.Sheet;
  open: boolean;
  onClose: () => void;
}) {
  const { color } = Theme.useTheme();

  return (
    <Pictured>
      <div className="phone-sheet" data-open={open}>
        <button
          aria-label="Schließen"
          className="phone-sheet-beside"
          type="button"
          onClick={onClose}
        />
        <div className="phone-sheet-paper">
          <View style={[styles.sheet, { backgroundColor: color.sheet }]}>
            <View style={[styles.grabber, { backgroundColor: color.hairline }]} />
            <LessonSheet
              lesson={lesson}
              homework={homework}
              onTick={nothing}
              onOpenHomework={nothing}
              onAdd={nothing}
              report={{ onPress: nothing }}
              onClose={onClose}
            />
          </View>
          <View style={styles.sheetHead}>
            <LessonSticker
              mark={lesson.mark}
              off={lesson.off !== undefined}
              size={Tokens.layout.sheetHead.size}
            />
          </View>
        </div>
      </div>
    </Pictured>
  );
}

/** A course's page in Noten. */
export function CourseScreen({ course }: { course: Demo.CourseId }) {
  const { color } = Theme.useTheme();
  const { name, mark, standing, parts, grades } = Demo.courses[course];

  return (
    <PhonePage
      back={
        <PageBar
          color={color.accent}
          onBack={nothing}
          action={{ label: "Note eintragen", icon: "plus", onPress: nothing }}
        />
      }
      leading={<Subject mark={mark} size={76} />}
      subtitle={Demo.term.name}
      title={name}
    >
      <View style={styles.grades}>
        <CourseFigures standing={standing} parts={parts} year={Demo.term.dates} />
        <GradeCurve
          scale="Points"
          grades={grades}
          dates={Demo.term.dates}
          slot={mark.slot}
          width={phone - 2 * Tokens.layout.margin}
        />
        <GradeList grades={grades} year={Demo.term.dates} />
      </View>
    </PhonePage>
  );
}

/** The top of Fehlzeiten: an absence that everybody has signed, and the ones before it. */
export function AbsencesScreen() {
  const { color } = Theme.useTheme();
  const [doctor, sick, stillSick] = Demo.absences;

  return (
    <PhonePage
      back={
        <PageBar
          color={color.accent}
          onBack={nothing}
          action={{ label: "Fehlzeit eintragen", icon: "plus", onPress: nothing }}
        />
      }
      title="Fehlzeiten"
    >
      <Segments
        label="Ansicht"
        options={[
          { value: "open", label: "Offen" },
          { value: "term", label: "Halbjahr" },
        ]}
        value={Option.some("open")}
        onChange={nothing}
        width={phone - 2 * Tokens.layout.margin}
      />
      <View>
        <SignedSlip slip={stillSick} />
        <DoneList
          done={[sick, doctor].map((slip) => ({ kind: "absence", slip }))}
          onOpen={nothing}
          onSettle={nothing}
        />
      </View>
    </PhonePage>
  );
}

/** A slip that everybody has signed, with its stamp. It lies there and answers nothing. */
export const SignedSlip = ({ slip }: { slip: Slip }) => (
  <AbsenceSlip slip={slip} today={Demo.date} tilt={0.6} onSign={nothing} onStamp={nothing} />
);

/** Meine Woche, with the arrows between its three weeks. */
export function WeekScreen({ week, onShow }: { week: number; onShow: (week: number) => void }) {
  const shown = Demo.weeks[week] ?? Demo.weeks[Demo.currentWeek];

  if (shown === undefined) return null;

  const arrow = (step: -1 | 1, label: string) => (
    <Pill
      disabled={Demo.weeks[week + step] === undefined}
      icon={step === -1 ? "back" : "chevron"}
      iconOnly
      bare
      label={label}
      onPress={() => onShow(week + step)}
    />
  );

  return (
    <PhonePage
      aside={
        <View style={styles.arrows}>
          {arrow(-1, "Vorige Woche")}
          {arrow(1, "Nächste Woche")}
        </View>
      }
      // Beside the arrows, with the margin and the gap between them.
      dates={{ room: 270 }}
      fill
      subtitle={`KW ${String(shown.number)}, ${shown.kind}`}
      title={shown.dates}
    >
      <WeekGrid page={week} size={weekSize} week={() => shown.grid} />
    </PhonePage>
  );
}

// The 844-point phone without its status bar, the week's dates and its tab bar.
const weekSize = { width: phone, height: 640 };

const styles = StyleSheet.create({
  screen: { width: phone, minHeight: "100%" },
  arrows: { flexDirection: "row", marginRight: Tokens.space.sm - Tokens.layout.margin },
  grades: { gap: Tokens.space.xl },
  still: { pointerEvents: "none" },
  sheet: {
    marginTop: Tokens.layout.sheetHead.over,
    padding: Tokens.layout.margin,
    paddingTop: Tokens.space.xl,
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
  },
  grabber: {
    position: "absolute",
    top: Tokens.space.sm,
    alignSelf: "center",
    width: 40,
    height: 5,
    borderRadius: 3,
  },
  sheetHead: { position: "absolute", top: 0, left: Tokens.layout.sheetHead.left },
  // Down to the phone's end, whose tab bar floats over it.
  panel: { flexGrow: 1, marginTop: Tokens.space.lg },
  grow: { flexGrow: 1 },
});

import { CourseFigures, GradeList } from "@stu/domain-ui/grade/CourseGrades";
import { GradeCurve } from "@stu/domain-ui/grade/GradeCurve";
import { Subject } from "@stu/domain-ui/grade/SubjectScale";
import { AgendaCard } from "@stu/domain-ui/timetable/AgendaCard";
import { WeekGrid } from "@stu/domain-ui/timetable/WeekGrid";
import { Hero } from "@stu/ui/Hero";
import { PageBar } from "@stu/ui/PageBar";
import { PageHeader, type PageHeaderProps } from "@stu/ui/PageHeader";
import { Pill } from "@stu/ui/Pill";
import { ScreenWidth } from "@stu/ui/ScreenWidth";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AbsenceCard } from "#/domain-ui/app/AbsenceCard.tsx";

import { Demo } from "./Demo.ts";

// The app's screens as the landing page shows them: the components with demo data, laid out the
// way variant B lays them out on a 390-point phone, under the status bar the phone frame draws.

/** How wide the phones are, in points. */
const phone = 390;

function PhoneScreen({ children }: { children: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <ScreenWidth.Pictured value={phone}>
      <View style={[styles.screen, { backgroundColor: color.canvas }]}>{children}</View>
    </ScreenWidth.Pictured>
  );
}

const PhonePage = (props: Omit<PageHeaderProps, "top">) => (
  <PhoneScreen>
    <PageHeader top={58} {...props} />
  </PhoneScreen>
);

/** Übersicht: the day, the absences, and a way into each course. */
export function TodayScreen({ onOpen }: { onOpen?: (id: string) => void }) {
  return (
    <PhoneScreen>
      <Hero subtitle="Das steht heute an:" title={`Moin, ${Demo.student}!`} top={70}>
        <AgendaCard items={Demo.today} onOpen={onOpen} />
        <AbsenceCard entries={Demo.absences} />
      </Hero>
    </PhoneScreen>
  );
}

/** A course's page in Noten. With `onBack`, it was opened from the Übersicht and leads back. */
export function CourseScreen({ course, onBack }: { course: Demo.CourseId; onBack?: () => void }) {
  const { color } = Theme.useTheme();
  const { name, mark, standing, parts, grades } = Demo.courses[course];

  return (
    <PhonePage
      back={
        <PageBar
          color={color.accent}
          onBack={() => onBack?.()}
          action={{ label: "Note eintragen", icon: "plus", onPress: () => undefined }}
        />
      }
      leading={<Subject mark={mark} size={76} />}
      subtitle={Demo.term.name}
      title={name}
    >
      <View style={styles.grades}>
        <CourseFigures standing={standing} parts={parts} today={Demo.date} />
        <GradeCurve
          scale="Points"
          grades={grades}
          dates={Demo.term.dates}
          slot={mark.slot}
          width={phone - 2 * Tokens.layout.margin}
        />
        <GradeList grades={grades} today={Demo.date} />
      </View>
    </PhonePage>
  );
}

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
});

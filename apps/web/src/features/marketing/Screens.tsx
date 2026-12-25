import { SubjectSticker } from "@stu/domain-ui/subject/SubjectSticker";
import { AgendaCard } from "@stu/domain-ui/timetable/AgendaCard";
import { WeekGrid } from "@stu/domain-ui/timetable/WeekGrid";
import { Hero } from "@stu/ui/Hero";
import { PageHeader, type PageHeaderProps } from "@stu/ui/PageHeader";
import { Pill } from "@stu/ui/Pill";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { AbsenceCard } from "#/domain-ui/app/AbsenceCard.tsx";
import { type Exam, GradesCard } from "#/domain-ui/app/GradesCard.tsx";

import { Demo } from "./Demo.ts";

// The app's screens as the landing page shows them: the components with demo data, laid out the
// way variant B lays them out on a 390-point phone, under the status bar the phone frame draws.

function PhoneScreen({ children }: { children: ReactNode }) {
  const { color } = Theme.useTheme();

  return <View style={[styles.screen, { backgroundColor: color.canvas }]}>{children}</View>;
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

/** A course page with its grades. With `onBack`, it was opened from the Übersicht and leads back. */
export function CourseScreen({
  course,
  exams,
  onSign,
  onBack,
}: {
  course: Demo.CourseId;
  exams: ReadonlyArray<Exam>;
  onSign?: (id: string) => void;
  onBack?: () => void;
}) {
  const { color, elevation } = Theme.useTheme();
  const { name, slot, teacher, term, oral } = Demo.courses[course];

  return (
    <PhonePage
      aside={
        <View
          style={[
            styles.artTile,
            {
              backgroundColor: color.surface,
              borderColor: color.cardEdge,
              boxShadow: elevation.float,
            },
          ]}
        >
          <SubjectSticker art={Demo.art[course]} size={70} />
        </View>
      }
      back={
        onBack === undefined ? undefined : <Pill icon="back" label="Übersicht" onPress={onBack} />
      }
      subtitle={`${teacher}, ${term}`}
      title={name}
    >
      <GradesCard
        average={Demo.confirmedAverage(exams)}
        exams={exams}
        oral={oral}
        slot={slot}
        onSign={onSign}
      />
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
const weekSize = { width: 390, height: 640 };

const styles = StyleSheet.create({
  screen: { width: 390, minHeight: "100%" },
  arrows: { flexDirection: "row", marginRight: Tokens.space.sm - Tokens.layout.margin },
  artTile: {
    width: 96,
    height: 96,
    borderRadius: Tokens.radius.tile + 4,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});

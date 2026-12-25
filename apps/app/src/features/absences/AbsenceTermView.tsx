import { useAtomValue } from "@effect/atom-react";
import type { CivilTime, Timetable } from "@stu/core";
import { AbsenceCalendar } from "@stu/domain-ui/absence/AbsenceCalendar";
import { NothingOpen } from "@stu/domain-ui/absence/AbsenceBoard";
import { Figures } from "@stu/domain-ui/grade/Figures";
import { Icon, type IconName } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusPastDisabled } from "@stu/ui/useFocusPastDisabled";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { type ComponentRef, type RefObject, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/** "Halbjahr": one term's absences as numbers and one square per school day. */
export function AbsenceTermView({
  accountId,
  reading,
  books,
  term,
  plan,
  today,
}: {
  readonly accountId: string;
  readonly reading: AbsencesState.Reading;
  readonly books: ReadonlyArray<AbsenceBook.TermAbsences>;
  readonly term: AbsenceBook.TermAbsences;
  readonly plan: Option.Option<Timetable.Plan<Timetable.Timed>>;
  readonly today: CivilTime.PlainDate;
}) {
  const router = useRouter();
  const teachers = useAtomValue(AbsencesState.teachers(accountId));
  const picked = usePickedDay(term.id);
  const { days, lessons, open } = term.counted;

  const weeks = AbsenceBook.calendar(
    term,
    { ...reading, teachers },
    Option.match(plan, { onNone: () => [], onSome: ({ closures }) => closures }),
    today,
  );

  // What is still open comes first, else the last day missed.
  const missed = weeks.flatMap((week) => week.days).filter((day) => day.missed !== undefined);
  const first = missed.findLast((day) => day.missed?.open === true) ?? missed.at(-1);

  const figure = (label: string, value: number) => ({
    label,
    value: Option.some({ text: String(value), approx: false }),
  });

  return (
    <View style={styles.view}>
      {books.length > 1 ? <TermArrows books={books} term={term} /> : null}
      <Figures
        figures={[
          { ...figure(days === 1 ? "Tag" : "Tage", days), tone: "accent" },
          figure(lessons === 1 ? "Stunde" : "Stunden", lessons),
          figure("noch offen", open),
        ]}
      />
      {missed.length === 0 ? <NothingOpen any={false} /> : null}
      <AbsenceCalendar
        weeks={weeks}
        chosen={picked.day ?? first?.date}
        tapped={picked.day !== undefined}
        onChoose={picked.choose}
        onOpen={(id) => router.push(AbsencesRoutes.signatures(id))}
      />
    </View>
  );
}

/** The day the student tapped in the term, forgotten once another term shows. */
export function usePickedDay(term: string) {
  const [picked, setPicked] = useState<
    { readonly term: string; readonly day: CivilTime.PlainDate } | undefined
  >(undefined);

  const haptic = useHaptics();

  return {
    day: picked?.term === term ? picked.day : undefined,
    choose: (day: CivilTime.PlainDate) => {
      haptic("tick");
      setPicked({ term, day });
    },
  };
}

/** The shown Halbjahr's name between the ways to the ones beside it. */
function TermArrows({
  books,
  term,
}: {
  readonly books: ReadonlyArray<AbsenceBook.TermAbsences>;
  readonly term: AbsenceBook.TermAbsences;
}) {
  const at = books.findIndex(({ id }) => id === term.id);
  const name = useRef<ComponentRef<typeof View>>(null);

  return (
    <View style={styles.arrows}>
      <Arrow icon="back" label="Voriges Halbjahr" to={Arr.get(books, at - 1)} beside={name} />
      <View ref={name} tabIndex={-1} style={styles.name}>
        <Text
          variant="headline"
          weight="heavy"
          accessibilityLiveRegion="polite"
          style={styles.centred}
        >
          {term.name}
        </Text>
      </View>
      <Arrow icon="chevron" label="Nächstes Halbjahr" to={Arr.get(books, at + 1)} beside={name} />
    </View>
  );
}

function Arrow({
  icon,
  label,
  to,
  beside,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly to: Option.Option<AbsenceBook.TermAbsences>;
  /** Takes the keyboard's focus once the way ends here. */
  readonly beside: RefObject<ComponentRef<typeof View> | null>;
}) {
  const router = useRouter();
  const haptic = useHaptics();
  const { color } = Theme.useTheme();
  const ref = useFocusPastDisabled(Option.isNone(to), beside);

  return (
    <Press
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={Option.isNone(to)}
      onPress={() => {
        haptic("tick");
        Option.map(to, ({ id }) => router.setParams({ halbjahr: id }));
      }}
      style={[styles.arrow, Option.isNone(to) ? styles.none : null]}
    >
      <Icon name={icon} color={color.accent} size={26} />
    </Press>
  );
}

const styles = StyleSheet.create({
  view: { gap: Tokens.space.md },
  arrows: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    // Close to the switch above and the numbers below, so a tapped day's words stay on the screen.
    marginHorizontal: -Tokens.space.md,
    marginVertical: -Tokens.space.sm,
  },
  name: { flexShrink: 1 },
  centred: { textAlign: "center" },
  arrow: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  none: { opacity: 0.25 },
});

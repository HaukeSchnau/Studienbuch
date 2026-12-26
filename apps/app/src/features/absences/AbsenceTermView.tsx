import { CivilTime, type Timetable } from "@stu/core";
import { AbsenceCalendar } from "@stu/domain-ui/absence/AbsenceCalendar";
import { NothingOpen } from "@stu/domain-ui/absence/AbsenceBoard";
import { Figures } from "@stu/domain-ui/grade/Figures";
import { Icon, type IconName } from "@stu/ui/Icon";
import type { Pages } from "@stu/ui/Pages";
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
import type { AbsencesState } from "./AbsencesState.ts";

/** A term's days, and the one the student chose there or by its slip beside. */
export function useTermDays({
  content,
  plan,
}: {
  readonly content: Option.Option<{
    readonly reading: AbsencesState.Reading;
    readonly term: AbsenceBook.TermAbsences;
    readonly today: CivilTime.PlainDate;
  }>;
  readonly plan: Option.Option<Timetable.Plan<Timetable.Timed>>;
}) {
  const [picked, setPicked] = useState<
    | {
        readonly term: string;
        readonly day: CivilTime.PlainDate;
        /** Its slip is to come into view, and hasn't yet. */
        readonly asks: boolean;
      }
    | undefined
  >(undefined);

  const haptic = useHaptics();
  const shown = Option.getOrUndefined(content)?.term;

  const weeks = Option.match(content, {
    onNone: () => [],
    onSome: ({ term, reading, today }) =>
      AbsenceBook.calendar(
        term,
        reading,
        Option.match(plan, { onNone: () => [], onSome: ({ closures }) => closures }),
        today,
      ),
  });

  const missed = AbsenceBook.missedIn(weeks);
  // Forgotten once another term shows.
  const tapped = picked !== undefined && picked.term === shown?.id ? picked.day : undefined;
  const chosen = tapped ?? AbsenceBook.opensOn(weeks);

  const on = missed.find(({ date }) => chosen !== undefined && CivilTime.order(date, chosen) === 0);

  return {
    weeks,
    chosen,
    tapped: tapped !== undefined,
    /** The absences on the chosen day, whose slips are marked beside the calendar. */
    marked: new Set(on?.missed?.absences.map(({ absence }) => absence)),
    /** Each choice in the calendar is a new one, also of the same day, and is answered once. */
    asked: tapped !== undefined && picked?.asks === true ? picked : undefined,
    answered: () => setPicked((last) => (last === undefined ? last : { ...last, asks: false })),
    /** `asks`: the slips stand beside the calendar. */
    choose: (day: CivilTime.PlainDate, asks: boolean) => {
      haptic("tick");

      if (shown !== undefined) setPicked({ term: shown.id, day, asks });
    },
    /** By its slip, which may lie in another term than the shown one. */
    mark: (day: CivilTime.PlainDate, term: string) => {
      haptic("tick");
      setPicked({ term, day, asks: false });
    },
    /** Back to the day the calendar starts with. */
    forget: () => setPicked(undefined),
  };
}

export interface AbsenceTermViewProps {
  readonly books: ReadonlyArray<AbsenceBook.TermAbsences>;
  readonly term: AbsenceBook.TermAbsences;
  readonly days: ReturnType<typeof useTermDays>;
  /** Alone under the switch, or as a page of its own beside or below "Offen". */
  readonly arrangement: Pages.Arrangement;
  /** "Offen" stands beside and says already that there is no absence yet. */
  readonly saidBeside: boolean;
  readonly onChoose: (day: CivilTime.PlainDate) => void;
}

/**
 * "Halbjahr": one term's absences as numbers and one square per school day. Until the first one, a
 * line and the empty calendar.
 */
export function AbsenceTermView({
  books,
  term,
  days,
  arrangement,
  saidBeside,
  onChoose,
}: AbsenceTermViewProps) {
  const router = useRouter();
  const { absences, days: missed, lessons, open } = term.counted;
  const empty = absences === 0;

  const figure = (label: string, value: number) => ({
    label,
    value: Option.some({ text: String(value), approx: false }),
  });

  const top = (
    <>
      {books.length > 1 ? <TermArrows books={books} term={term} /> : null}
      {!empty ? (
        <Figures
          figures={[
            { ...figure(missed === 1 ? "Tag" : "Tage", missed), tone: "accent" },
            figure(lessons === 1 ? "Stunde" : "Stunden", lessons),
            figure("noch offen", open),
          ]}
        />
      ) : saidBeside ? null : (
        <NothingOpen any={false} />
      )}
    </>
  );

  const below = arrangement === "Below";

  return (
    <View style={styles.view}>
      {below ? null : top}
      <AbsenceCalendar
        weeks={days.weeks}
        empty={empty}
        chosen={days.chosen}
        tapped={days.tapped}
        onChoose={onChoose}
        onOpen={(id) => router.push(AbsencesRoutes.signatures(id))}
        grows={arrangement !== "One"}
        aside={below ? top : undefined}
      />
    </View>
  );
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

import type { CivilTime } from "@stu/core";
import { AbsenceList } from "@stu/domain-ui/absence/AbsenceList";
import { Icon, type IconName } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusPastDisabled } from "@stu/ui/useFocusPastDisabled";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { type ComponentRef, type RefObject, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import type { AbsencesState } from "./AbsencesState.ts";

/** "Halbjahr": one term's absences, newest first. */
export function AbsenceTermView({
  reading,
  books,
  term,
  today,
}: {
  readonly reading: AbsencesState.Reading;
  readonly books: ReadonlyArray<AbsenceBook.TermAbsences>;
  readonly term: AbsenceBook.TermAbsences;
  readonly today: CivilTime.PlainDate;
}) {
  const router = useRouter();

  return (
    <View style={styles.view}>
      {books.length > 1 ? <TermArrows books={books} term={term} /> : null}
      <AbsenceList
        absences={term.absences.map((each) => AbsenceBook.line(each, reading))}
        today={today}
        onSignatures={(id) => router.push(AbsencesRoutes.signatures(id))}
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

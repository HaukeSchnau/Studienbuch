import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DayList } from "@stu/domain-ui/timetable/DayList";
import { HolidaySky } from "@stu/domain-ui/timetable/HolidaySky";
import { DayWave } from "@stu/domain-ui/timetable/DayWave";
import { Shower } from "@stu/domain-ui/timetable/Shower";
import { Tokens } from "@stu/ui/Tokens";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useIsFocused, useRouter } from "expo-router";
import { useEffect } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { TimetableRoutes } from "../timetable/TimetableRoutes.ts";
import { OverviewState } from "./OverviewState.ts";

/** The day on the Übersicht's wave, each lesson opening its sheet. */
export function DayOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const haptic = useHaptics();
  const wide = useWidePage();
  const agenda = useAtomValue(OverviewState.agenda(accountId));
  const setShower = useAtomSet(OverviewState.shower);
  const touched = () => setShower((last) => Shower.more(last, performance.now()));

  return Option.match(agenda, {
    onNone: () => null,
    onSome: ({ day, stand, lastCourses }) => (
      // Phones send a touch and browsers a pointer. The keys and a mouse on its way send the marker.
      <View onTouchStart={touched} onPointerDown={touched}>
        <DayWave
          day={day}
          stand={stand}
          lastCourses={lastCourses}
          wide={wide}
          onOpen={(id) => router.push(TimetableRoutes.lesson(id))}
          onTake={() => haptic("light")}
          onLesson={() => {
            haptic("tick");
            touched();
          }}
        />
      </View>
    ),
  });
}

/** Whether the Übersicht has snow over it: in the winter holidays. */
export const useSnow = (accountId: string) =>
  Option.exists(
    useAtomValue(OverviewState.agenda(accountId)),
    ({ day }) => day.holidays?.winter === true,
  );

/**
 * The snow. It falls for about 20 seconds once the Übersicht is in front and after each touch of its
 * wave, and rests while another screen or another app is in front. With reduced motion there is none.
 */
export const DaySnow = () => (useReducedMotion() ? null : <Snowfall />);

function Snowfall() {
  const { shower, end } = useSnowfall();

  return <HolidaySky shower={shower} onEnd={end} />;
}

/** The shower over the Übersicht, for as long as its sky is drawn: a new sky starts a new one. */
export const useSnowfall = () => {
  const [shower, setShower] = useAtom(OverviewState.shower);
  const shown = useAtomValue(AppLifecycle.state);

  const active = Option.match(AsyncResult.value(shown), {
    onNone: () => true,
    onSome: ({ foreground }) => foreground,
  });

  const inFront = useIsFocused() && active;

  useEffect(() => () => setShower(Shower.initial), [setShower]);

  useEffect(() => {
    if (!inFront) return;

    setShower((last) => Shower.resumed(last, performance.now()));

    return () => setShower((last) => Shower.rested(last, performance.now()));
  }, [inFront, setShower]);

  return {
    shower,
    end: (crossing: number) => setShower((last) => Shower.ended(last, performance.now(), crossing)),
  };
};

/** The same day as a list, at large text sizes. */
export function DayListOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const agenda = useAtomValue(OverviewState.agenda(accountId));
  const { card, stand, lastCourses } = Option.getOrUndefined(agenda) ?? {};

  return card === undefined ? null : (
    <DayList
      items={card.items}
      notice={card.notice}
      stand={stand}
      lastCourses={lastCourses}
      onOpen={(id) => router.push(TimetableRoutes.lesson(id))}
    />
  );
}

/**
 * Whether the Übersicht has the room of a tablet or a wide page: a larger wave, and two columns. Larger
 * text needs more of it.
 */
export const useWidePage = () => {
  const { width, fontScale } = useWindowDimensions();

  return width >= Tokens.layout.wideBreakpoint * Math.max(1, fontScale);
};

/** Whose day the list shows when it isn't today's: "Das steht morgen an:". */
export const useDayHeading = (accountId: string) => useAtomValue(OverviewState.heading(accountId));

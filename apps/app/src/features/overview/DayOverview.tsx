import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DayList } from "@stu/domain-ui/timetable/DayList";
import { HolidaySky } from "@stu/domain-ui/timetable/HolidaySky";
import { DayWave } from "@stu/domain-ui/timetable/DayWave";
import { Shower } from "@stu/domain-ui/timetable/Shower";
import { Frame } from "@stu/ui/Frame";
import { Pages } from "@stu/ui/Pages";
import { PerchesContext } from "@stu/ui/usePerch";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useWindowDimensions, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { useInFront } from "../../ui/navigation/useInFront.ts";
import { BrowserWarning } from "../keys/BrowserWarning.tsx";
import { TermChangeRoutes } from "../term-change/TermChangeRoutes.ts";
import type { useLessonBeside } from "../timetable/useLessonBeside.ts";
import { OverviewState } from "./OverviewState.ts";

/** The places of the day's lessons, and how one opens. */
type Lessons = Pick<ReturnType<typeof useLessonBeside>, "perches" | "open">;

/** The day on the Übersicht's wave, each lesson opening its sheet. */
export function DayOverview({
  accountId,
  lessons: { perches, open },
}: {
  readonly accountId: string;
  readonly lessons: Lessons;
}) {
  const haptic = useHaptics();
  const wide = useWidePage();
  const agenda = useAtomValue(OverviewState.agenda(accountId));
  const router = useRouter();
  const openCourses = (termId: string) => router.push(TermChangeRoutes.courses(termId));
  const setShower = useAtomSet(OverviewState.shower);
  const celebration = useAtomValue(OverviewState.celebration(accountId));
  const setCelebrated = useAtomSet(OverviewState.celebrated(accountId));
  const inFront = useInFront();
  const touched = () => setShower((last) => Shower.more(last, performance.now()));

  return Option.match(agenda, {
    onNone: () => null,
    onSome: ({ day, stand, lastCourses }) => (
      <PerchesContext value={perches}>
        {/* Phones send a touch and browsers a pointer. The keys and a mouse on its way send the marker. */}
        <View onTouchStart={touched} onPointerDown={touched}>
          <DayWave
            day={day}
            note={<BrowserWarning accountId={accountId} />}
            stand={stand}
            lastCourses={lastCourses}
            onAnswer={openCourses}
            wide={wide}
            celebrates={inFront && Option.isSome(celebration)}
            onCelebrated={() => Option.map(celebration, (on) => setCelebrated({ on }))}
            onOpen={(id) => {
              const stop = day.stops.find((each) => each.id === id);

              if (stop?.kind === "lesson") open(stop);
            }}
            onTake={() => haptic("light")}
            onLesson={() => {
              haptic("tick");
              touched();
            }}
          />
        </View>
      </PerchesContext>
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
  const inFront = useInFront();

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
export function DayListOverview({
  accountId,
  lessons: { perches, open },
}: {
  readonly accountId: string;
  readonly lessons: Lessons;
}) {
  const agenda = useAtomValue(OverviewState.agenda(accountId));
  const router = useRouter();
  const openCourses = (termId: string) => router.push(TermChangeRoutes.courses(termId));
  const { card, day, stand, lastCourses } = Option.getOrUndefined(agenda) ?? {};

  const note = <BrowserWarning accountId={accountId} />;

  return card === undefined ? (
    note
  ) : (
    <PerchesContext value={perches}>
      <DayList
        items={card.items}
        news={day?.news}
        notice={card.notice}
        note={note}
        stand={stand}
        lastCourses={lastCourses}
        onAnswer={openCourses}
        onOpen={(id) => {
          const item = card.items.find((each) => each.id === id);

          if (item?.kind === "lesson") open(item);
        }}
      />
    </PerchesContext>
  );
}

/**
 * Whether the Übersicht has the room of a tablet or a wide page: a larger wave, and two columns. Larger
 * text needs more of it.
 */
export const useWidePage = () => {
  const { fontScale } = useWindowDimensions();

  return Pages.listsBeside(Frame.useFrame(), fontScale);
};

/** Whose day the list shows when it isn't today's: "Das steht morgen an:". */
export const useDayHeading = (accountId: string) => useAtomValue(OverviewState.heading(accountId));

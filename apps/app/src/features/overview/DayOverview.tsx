import { useAtomValue } from "@effect/atom-react";
import { DayList } from "@stu/domain-ui/timetable/DayList";
import { DayWave } from "@stu/domain-ui/timetable/DayWave";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { useWindowDimensions } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { TimetableRoutes } from "../timetable/TimetableRoutes.ts";
import { OverviewState } from "./OverviewState.ts";

/** The day on the Übersicht's wave, each lesson opening its sheet. */
export function DayOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const haptic = useHaptics();
  const wide = useWidePage();
  const agenda = useAtomValue(OverviewState.agenda(accountId));

  return Option.match(agenda, {
    onNone: () => null,
    onSome: ({ day, stand }) => (
      <DayWave
        day={day}
        stand={stand}
        wide={wide}
        onOpen={(id) => router.push(TimetableRoutes.lesson(id))}
        onTake={() => haptic("light")}
        onLesson={() => haptic("tick")}
      />
    ),
  });
}

/** The same day as a list, at large text sizes. */
export function DayListOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const agenda = useAtomValue(OverviewState.agenda(accountId));
  const { card, stand } = Option.getOrUndefined(agenda) ?? {};

  return card === undefined ? null : (
    <DayList
      items={card.items}
      notice={card.notice}
      stand={stand}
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

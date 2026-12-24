import { useAtomValue } from "@effect/atom-react";
import { AgendaCard } from "@stu/domain-ui/timetable/AgendaCard";
import { DayWave } from "@stu/domain-ui/timetable/DayWave";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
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
  const agenda = useAtomValue(OverviewState.agenda(accountId));

  return Option.match(agenda, {
    onNone: () => null,
    onSome: ({ day, stand }) => (
      <DayWave
        day={day}
        stand={stand}
        onOpen={(id) => router.push(TimetableRoutes.lesson(id))}
        onTake={() => haptic("light")}
        onLesson={() => haptic("tick")}
      />
    ),
  });
}

/** The same day as a list on a card, at large text sizes and on wide screens. */
export function DayList({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const agenda = useAtomValue(OverviewState.agenda(accountId));
  const { card, stand } = Option.getOrUndefined(agenda) ?? {};

  return card === undefined ? null : (
    <AgendaCard
      items={card.items}
      notice={card.notice}
      stand={stand}
      onOpen={(id) => router.push(TimetableRoutes.lesson(id))}
    />
  );
}

/** Whether the day is a list: at large text sizes, and from 768 points on, which has no wave yet. */
export const useDayListed = () => {
  const { width } = useWindowDimensions();

  return useLargeText() || width >= Tokens.layout.wideBreakpoint;
};

/** The list's heading in the hero, "Das steht heute an:". */
export const useDayHeading = (accountId: string) => useAtomValue(OverviewState.heading(accountId));

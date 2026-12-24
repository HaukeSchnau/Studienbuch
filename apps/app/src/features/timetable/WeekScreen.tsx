import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { AgendaCard } from "@stu/domain-ui/timetable/AgendaCard";
import { DaySwitch } from "@stu/domain-ui/timetable/DaySwitch";
import { WeekGrid } from "@stu/domain-ui/timetable/WeekGrid";
import { WideWeekGrid } from "@stu/domain-ui/timetable/WideWeekGrid";
import { Arrive } from "@stu/ui/Arrive";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { MarkerBlob } from "@stu/ui/MarkerBlob";
import { Pill } from "@stu/ui/Pill";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { ArrowKeys } from "../../ui/ArrowKeys.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { TimetableRoutes } from "./TimetableRoutes.ts";
import { WeekState } from "./WeekState.ts";

/**
 * "Meine Woche", the Flutter app's week: the grid of the shown week under its dates, with
 * "KW 47, A-Woche" and arrows between weeks. At large text sizes a day list with a day switcher
 * takes the grid's place, and so it does for a day whose "+1" was tapped. A lesson opens its sheet
 * over the week. A school without a timetable gets a card saying so.
 */
export function WeekScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <HeroScreen title="Meine Woche" />,
    onSome: (accountId) => (
      <FirstScreen.Tab>
        <AccountWeek accountId={accountId} />
      </FirstScreen.Tab>
    ),
  });
}

function AccountWeek({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const refresh = DeviceStatus.useRefresh(accountId);
  const { color } = Theme.useTheme();
  const { width } = useWindowDimensions();
  const large = useLargeText();
  // The shown week and the list's day live in the address: `?kw=2026-W48&tag=2026-11-26`.
  const { kw = "", tag } = useLocalSearchParams<{ kw?: string; tag?: string }>();
  const list = large || tag !== undefined;
  const screen = useAtomValue(WeekState.screen({ accountId, requested: kw }));
  // The week it opens on stays read while the student browses, so stepping to another week never
  // drops the header, and the focus on its arrows, for a fresh read.
  useAtomMount(WeekState.screen({ accountId, requested: "" }));

  const open = (id: string) => router.push(TimetableRoutes.lesson(id));

  // Until the timetable is read, the canvas alone, so the header's line doesn't change as it appears.
  if (Option.isNone(screen)) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { week, current, heading, name, offline, card } = screen.value;
  const wide = width >= Tokens.layout.wideBreakpoint;
  const show = (week: string | undefined) => router.setParams({ kw: week, tag: undefined });
  const showDay = (day: string | undefined) => router.setParams({ tag: day });
  const fill = card._tag === "Week" && !list && !wide;

  return (
    <HeroScreen
      title={heading}
      dates
      fill={fill}
      subtitle={name}
      maxWidth={Tokens.layout.weekMaxWidth}
      status={<OfflineChip offline={offline} />}
      refresh={refresh}
      action={
        !large && tag !== undefined
          ? { label: "Ganze Woche", shown: true, onPress: () => showDay(undefined) }
          : { label: "Heute", shown: !current, onPress: () => show(undefined) }
      }
      aside={
        <View style={[styles.arrows, wide ? styles.arrowsWide : null]}>
          <Pill
            icon="back"
            iconOnly
            bare
            label="Vorige Woche"
            onPress={() => show(week.previous)}
          />
          <Pill
            icon="chevron"
            iconOnly
            bare
            label="Nächste Woche"
            onPress={() => show(week.next)}
          />
        </View>
      }
    >
      <ArrowKeys left={() => show(week.previous)} right={() => show(week.next)} />
      <Arrive delay={110} style={[styles.band, card._tag === "Week" && !list ? styles.grow : null]}>
        {WeekState.Card.$match(card, {
          Reading: () => null,
          NoTimetable: () => <NoTimetable />,
          Week: (shown) => {
            if (!list) {
              return wide ? (
                <WideWeekGrid week={shown.week} stand={shown.stand} onOpen={open} />
              ) : (
                <WeekGrid
                  week={shown.week}
                  stand={shown.stand}
                  onOpen={open}
                  onOpenDay={(day) => showDay(shown.week.days[day]?.id)}
                />
              );
            }

            const chosen = shown.week.days.findIndex((day) => day.id === tag);
            const today = shown.week.days.findIndex((day) => day.today);
            const selected = chosen === -1 ? Math.max(today, 0) : chosen;
            const day = shown.days[selected];

            return (
              <>
                <DaySwitch
                  days={shown.week.days}
                  selected={selected}
                  onSelect={(index) => showDay(shown.week.days[index]?.id)}
                />
                <AgendaCard
                  items={day?.items ?? []}
                  notice={day?.notice}
                  stand={shown.stand}
                  onOpen={open}
                />
              </>
            );
          },
        })}
      </Arrive>
    </HeroScreen>
  );
}

/** A school that hasn't brought its timetable into Studienbuch (D105, answer 5). */
function NoTimetable() {
  const { color, subject } = Theme.useTheme();

  return (
    <Card style={styles.empty}>
      <MarkerBlob tint={subject.green.tint} seed={1} size={64}>
        <Icon name="calendar" color={subject.green.text} size={32} />
      </MarkerBlob>
      <Text variant="title2" style={[styles.centred, { color: color.ink }]}>
        Noch kein Stundenplan
      </Text>
      <Text variant="callout" style={[styles.centred, { color: color.inkSoft }]}>
        Deine Schule stellt ihren Stundenplan noch nicht in Studienbuch bereit. Sobald sie das tut,
        stehen hier deine Stunden, mit Vertretungen und Ferien.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  // Out to the grid's right edge, on a phone and in the wide card.
  arrows: { flexDirection: "row", marginRight: Tokens.space.sm - Tokens.layout.margin },
  arrowsWide: { marginRight: Tokens.layout.gutter - Tokens.layout.margin },
  band: { gap: Tokens.space.md },
  grow: { flexGrow: 1 },
  empty: {
    alignItems: "center",
    gap: Tokens.space.sm,
    paddingHorizontal: Tokens.space.xl,
    paddingVertical: Tokens.space.xl,
  },
  centred: { textAlign: "center", maxWidth: 320 },
});

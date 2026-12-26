import { useAtomValue } from "@effect/atom-react";
import { DayArt } from "@stu/domain-ui/timetable/DayArt";
import { DayList } from "@stu/domain-ui/timetable/DayList";
import { DaySwitch } from "@stu/domain-ui/timetable/DaySwitch";
import { WeekGrid } from "@stu/domain-ui/timetable/WeekGrid";
import { Frame } from "@stu/ui/Frame";
import { Arrive } from "@stu/ui/Arrive";
import { Pill } from "@stu/ui/Pill";
import { Glide } from "@stu/ui/Glide";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { PerchesContext } from "@stu/ui/usePerch";
import { useRefocus } from "@stu/ui/useRefocus";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { FirstScreen } from "../../ui/navigation/FirstScreen.ts";
import { StickerLine } from "../../ui/StickerLine.tsx";
import { ArrowKeys } from "../../ui/ArrowKeys.tsx";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { useOpenCourses } from "../term-change/useOpenCourses.ts";
import { LessonBeside } from "./LessonBeside.tsx";
import { useLessonBeside } from "./useLessonBeside.ts";
import { WeekState } from "./WeekState.ts";

/**
 * "Meine Woche": the grid of the shown week under its dates, with "KW 47, A-Woche" and arrows between
 * weeks, which also turn under the finger. A tapped weekday grows and shows everything. At large text
 * sizes a day list with a day switcher takes the grid's place. A lesson opens its sheet over the
 * week. A school without a timetable gets a line saying so.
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
  const haptic = useHaptics();
  const { color } = Theme.useTheme();
  const { width } = Frame.useFrame();
  const list = useLargeText();
  const { ref: arrow, refocus: toArrow } = useRefocus();
  const { perches, open, chosen: lesson, lift, beside } = useLessonBeside();
  // The shown week and its chosen day, in the list or grown in the grid, live in the address:
  // `?kw=2026-W48&tag=2026-11-26`.
  const { kw = "", tag } = useLocalSearchParams<{ kw?: string; tag?: string }>();

  const page = Option.getOrElse(
    useAtomValue(WeekState.page({ accountId, requested: kw })),
    () => 0,
  );

  const weeks = useAtomValue(WeekState.around({ accountId, page }));
  const openCourses = useOpenCourses(accountId);
  const current = weeks.get(page);
  const hours = Option.getOrUndefined(useAtomValue(WeekState.hours(accountId)));

  // Until the timetable is read, the canvas alone, so the header's line doesn't change as it appears.
  if (current === undefined) {
    return <View style={[styles.blank, { backgroundColor: color.canvas }]} />;
  }

  const { heading, name, offline, card } = current;
  const wide = width >= Tokens.layout.wideWeek;
  // It stays while an older week is still read, so the finger can go on.
  const grid = card._tag !== "NoTimetable" && !list;

  const cardOf = (each: number) => {
    const shown = weeks.get(each)?.card;

    return shown?._tag === "Week" ? shown : undefined;
  };

  const gridOf = (each: number) => cardOf(each)?.week;

  // While an older week is still read, the opening one tells whether the line needs room.
  const keepsRoom = (cardOf(page) ?? cardOf(0))?.lastCourses !== undefined;

  const chosen = gridOf(page)?.days.findIndex((day) => day.id === tag) ?? -1;
  const grown = chosen === -1 ? undefined : chosen;
  // Its lessons move, so a sheet beside one goes.
  const show = (day: string | undefined) => router.setParams({ tag: day, stunde: undefined });

  const listed = list && card._tag === "Week" ? card : undefined;
  const today = listed?.week.days.findIndex((day) => day.today) ?? -1;
  const selected = grown ?? Math.max(today, 0);
  // The day the list shows, whose date is the title.
  const day = listed?.days[selected];

  // The grown weekday stays grown in the next week. The list starts anew.
  const turn = (to: number) => {
    haptic("tick");
    router.setParams({
      kw: to === 0 ? undefined : weeks.get(to)?.id,
      tag: list || grown === undefined ? undefined : gridOf(to)?.days[grown]?.id,
      stunde: undefined,
    });
  };

  return (
    <View style={styles.blank}>
      <HeroScreen
        title={day?.date ?? heading}
        dates
        fill={grid}
        subtitle={name}
        maxWidth={Tokens.layout.weekMaxWidth}
        status={<OfflineChip offline={offline} />}
        refresh={refresh}
        action={{
          label: "Heute",
          shown: page !== 0,
          onPress: () => {
            turn(0);
            // "Heute" hides itself, and its focus would fall to the page.
            toArrow();
          },
        }}
        aside={
          <View style={styles.arrows}>
            <Pill
              ref={arrow}
              icon="back"
              iconOnly
              bare
              label="Vorige Woche"
              onPress={() => turn(page - 1)}
            />
            <Pill
              icon="chevron"
              iconOnly
              bare
              label="Nächste Woche"
              onPress={() => turn(page + 1)}
            />
          </View>
        }
      >
        <ArrowKeys left={() => turn(page - 1)} right={() => turn(page + 1)} />
        <PerchesContext value={perches}>
          <Arrive delay={110} style={[styles.band, grid ? styles.grow : null]}>
            {grid ? (
              <View style={[styles.grow, lift > 0 ? styles.lifted : null]}>
                <Glide y={-lift} spring="sheetOpen" style={styles.grow}>
                  <WeekGrid
                    page={page}
                    week={gridOf}
                    onTurn={turn}
                    hours={hours}
                    wide={wide}
                    grown={grown}
                    onGrow={(day) => {
                      haptic("tick");
                      show(day === grown ? undefined : gridOf(page)?.days[day]?.id);
                    }}
                    stand={card._tag === "Week" ? card.stand : undefined}
                    lastCourses={keepsRoom ? (each) => cardOf(each)?.lastCourses?.week : undefined}
                    onAnswer={openCourses}
                    chosen={lesson}
                    onOpen={(id) => {
                      const cell = gridOf(page)?.cells.find((each) => each.id === id);

                      if (cell !== undefined) open(cell);
                    }}
                  />
                </Glide>
              </View>
            ) : (
              WeekState.Card.$match(card, {
                Reading: () => null,
                NoTimetable: () => <NoTimetable />,
                Week: (shown) => (
                  <>
                    <DaySwitch
                      days={shown.week.days}
                      selected={selected}
                      onSelect={(index) => show(shown.week.days[index]?.id)}
                    />
                    <DayList
                      items={day?.items ?? []}
                      notice={day?.notice}
                      stand={shown.stand}
                      lastCourses={shown.lastCourses?.days[selected]}
                      onAnswer={openCourses}
                      onOpen={(id) => {
                        const item = day?.items.find((each) => each.id === id);

                        if (item?.kind === "lesson") open(item);
                      }}
                    />
                  </>
                ),
              })
            )}
          </Arrive>
        </PerchesContext>
      </HeroScreen>
      <LessonBeside accountId={accountId} {...beside} />
    </View>
  );
}

/**
 * A school whose timetable isn't in Studienbuch, for whatever reason. Words approved by the legal
 * thread on 26.12.2026.
 */
function NoTimetable() {
  return (
    <StickerLine
      drawing={DayArt.calendar}
      text="Der Stundenplan deiner Schule steht noch nicht in Studienbuch bereit."
      more="Sobald er da ist, stehen hier deine Stunden, mit Vertretungen und Ferien."
    />
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  // Out to the grid's right edge.
  arrows: { flexDirection: "row", marginRight: Tokens.space.sm - Tokens.layout.margin },
  band: { gap: Tokens.space.md },
  grow: { flexGrow: 1 },
  // What moves up under a sheet doesn't reach the title.
  lifted: { overflow: "hidden" },
});

import { useAtomValue } from "@effect/atom-react";
import { BlueNote } from "@stu/domain-ui/homework/BlueNote";
import { FirstBeside, FirstHomework } from "@stu/domain-ui/homework/FirstHomework";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { HomeworkLine } from "@stu/domain-ui/homework/HomeworkLine";
import { sheetWidth } from "@stu/domain-ui/homework/HomeworkSheet";
import { HomeworkTitle } from "@stu/domain-ui/homework/HomeworkTitle";
import { useHomeworkList } from "@stu/domain-ui/homework/useHomeworkList";
import { Frame } from "@stu/ui/Frame";
import { Glyph, type PageAction, PageBar } from "@stu/ui/PageBar";
import type { Pages } from "@stu/ui/Pages";
import { Springs } from "@stu/ui/Springs";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useKeptRows } from "@stu/ui/useKeptFocus";
import { useSettled } from "@stu/ui/useSettled";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { use } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { isIPad } from "../../ui/is-ipad.ts";
import { columnEdge } from "../../ui/menu-line.ts";
import { MenuLine, menuTitle } from "../../ui/MenuLine.tsx";
import { useHeroTop } from "../../ui/useHeroTop.ts";
import { useKeptTop } from "../../ui/useKeptTop.ts";
import { CornerTaken, useMenuLine } from "../../ui/useMenuLine.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { SecondPage } from "../../ui/SecondPage.tsx";
import { TwoPages, usePages } from "../../ui/TwoPages.tsx";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkRefusals } from "./HomeworkRefusals.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { HomeworkUndo } from "./HomeworkUndo.tsx";
import { useChosen } from "./useChosen.ts";
import { useHomeworkSheet } from "./useHomeworkSheet.tsx";
import { useSeen } from "./useSeen.ts";
import { useToggle } from "./useToggle.ts";

/**
 * "Hausaufgaben", the Übersicht's blue panel as a whole page: every homework by when it is due, and
 * what is done below, whose box opens it again. Where two pages fit, the chosen one's sheet lies beside
 * or below it.
 */
export function HomeworkListScreen() {
  const { color } = Theme.useTheme();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => (
      <View style={[styles.screen, { backgroundColor: color.panel }]}>
        <TopStatusBar style="light" />
        <AccountHomework accountId={accountId} />
      </View>
    ),
  });
}

function AccountHomework({ accountId }: { readonly accountId: string }) {
  const status = useAtomValue(HomeworkState.screen(accountId));

  return Option.isNone(status) ? null : <Homework accountId={accountId} screen={status.value} />;
}

/** The list, and where two pages fit the chosen homework's sheet with it. */
function Homework({
  accountId,
  screen,
}: {
  readonly accountId: string;
  readonly screen: HomeworkState.Screen;
}) {
  const { color } = Theme.useTheme();
  const homework = HomeworkState.known(screen);
  const chosen = useChosen(homework, screen.today);
  // The list keeps its half while no sheet lies beside it, so its title never moves.
  const arrangement = usePages();
  const router = useRouter();

  // An old link still has a sheet there, which says that its homework is gone.
  const isFirst =
    homework?.length === 0 && !HomeworkState.ever(screen) && chosen.chosen === undefined;

  // The backpack stays while it fades out, as the first sheet comes.
  const [stood] = useSettled(isFirst, Springs.takes("rowClose"));

  const add: PageAction | undefined = screen.readable
    ? {
        label: "Hausaufgabe hinzufügen",
        icon: "plus",
        onPress: () => router.push(HomeworkRoutes.add),
      }
    : undefined;

  return (
    <TwoPages
      arrangement={arrangement}
      ground={color.panel}
      onTouch={chosen.touch}
      corner={add === undefined ? undefined : <Glyph {...add} color={white} />}
      first={
        <View style={styles.screen}>
          <Page
            accountId={accountId}
            screen={screen}
            add={add}
            beside={arrangement === "One" ? undefined : { ...chosen, low: arrangement === "Below" }}
          />
          <HomeworkUndo accountId={accountId} arrangement={arrangement} />
        </View>
      }
      second={
        <>
          {homework === undefined || chosen.chosen === undefined ? null : (
            <Beside
              key={chosen.chosen}
              accountId={accountId}
              id={chosen.chosen}
              screen={screen}
              chosen={chosen}
              arrangement={arrangement}
            />
          )}
          {isFirst || stood ? <FirstBeside leaves={!isFirst} /> : null}
        </>
      }
    />
  );
}

/** The chosen homework's sheet on the second page. */
function Beside({
  accountId,
  id,
  screen,
  chosen,
  arrangement,
}: {
  readonly accountId: string;
  readonly id: string;
  readonly screen: HomeworkState.Screen;
  readonly chosen: Chosen;
  readonly arrangement: Pages.Arrangement;
}) {
  const { color } = Theme.useTheme();
  const low = arrangement === "Below";
  const page = Frame.useFrame();
  const line = useMenuLine();

  const { sheet, dialog } = useHomeworkSheet({
    accountId,
    id,
    screen,
    back: chosen.goOn,
    beside: {
      flies: chosen.next === undefined ? undefined : low ? "below" : "right",
      // As high as the page leaves it, with "Löschen" and the tab bar below.
      height: Math.min(520, Math.max(270, page.height - (low ? 205 : 260))),
      focuses: chosen.focuses,
    },
  });

  return (
    <>
      <SecondPage arrangement={arrangement} ground={color.panel}>
        <View style={[styles.sheet, low ? styles.apart : line === undefined ? styles.lower : null]}>
          {sheet}
        </View>
      </SecondPage>
      {dialog}
    </>
  );
}

type Chosen = ReturnType<typeof useChosen>;

function Page({
  accountId,
  screen,
  add,
  beside,
}: {
  readonly accountId: string;
  readonly screen: HomeworkState.Screen;
  readonly add: PageAction | undefined;
  /** The sheet that lies beside or below the list. */
  readonly beside: (Pick<Chosen, "chosen" | "choose"> & { readonly low: boolean }) | undefined;
}) {
  const { today, locked, offline, reading } = screen;
  const { color } = Theme.useTheme();
  const router = useRouter();
  const top = useHeroTop(Tokens.space.lg);
  const { top: bars } = useSafeAreaInsets();
  const line = useMenuLine();
  const cornerTaken = use(CornerTaken);
  const { width } = Frame.useFrame();
  const edge = columnEdge(width, Tokens.layout.contentMaxWidth);
  const above = line && menuTitle(line, { title: "Hausaufgaben", back: true, edge });
  const onFeel = useHaptics();
  const seen = useSeen();
  const evening = useAtomValue(HomeworkState.evening(accountId));
  const onToggle = useToggle(accountId);

  const { lines, layer, onTick, onPass } = useHomeworkList({
    homework: HomeworkState.known(screen),
    ever: HomeworkState.ever(screen),
    today,
    scope: "all",
    onToggle,
    onFeel,
    seen,
  });

  // On two pages the list says it in a line, and the backpack stands on the second one.
  const isFirst =
    beside === undefined && lines.some(({ line }) => line._tag === "NothingOpen" && !line.ever);

  // It stays while it fades out, as the first row fades in.
  const [stood] = useSettled(isFirst, Springs.takes("rowClose"));

  const rows = useKeptRows(lines, ({ line }, key) => line._tag === "Row" && line.source.id === key);

  const kept = useKeptTop({
    top: bars,
    go: (offset) => rows.ref.current?.scrollToOffset({ offset, animated: false }),
  });

  const onOpen = useStableCallback((id: string) => {
    if (beside === undefined) router.push(HomeworkRoutes.detail(id));
    else beside.choose(id);
  });

  const low = beside?.low === true;
  const onBack = () => Navigate.back(router, "/");

  return (
    <>
      <FlatList
        ref={rows.ref}
        onScrollToIndexFailed={rows.onScrollToIndexFailed}
        style={styles.screen}
        // On iOS the content then ends above the tab bar, and starts below the status bar.
        contentInsetAdjustmentBehavior="automatic"
        scrollToOverflowEnabled={isIPad}
        // As in HeroScreen.
        scrollsToTop={line === undefined}
        onScrollBeginDrag={kept.onScrollBeginDrag}
        onScroll={kept.onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[styles.content, { paddingTop: above === undefined ? top : 0 }]}
        ListHeaderComponentStyle={isFirst ? styles.grow : undefined}
        ListHeaderComponent={
          <View style={[styles.column, isFirst ? styles.grow : null]}>
            {line === undefined ? (
              <View style={styles.bar}>
                <PageBar
                  color={white}
                  title={low ? "Hausaufgaben" : undefined}
                  titleColor={white}
                  onBack={onBack}
                  action={add}
                />
              </View>
            ) : null}
            {above !== undefined || (low && line === undefined) ? null : (
              <HomeworkTitle
                variant="screen"
                size={32}
                room={Math.min(width, Tokens.layout.contentMaxWidth) - 2 * Tokens.layout.margin}
                accessibilityRole="header"
                style={styles.title}
              />
            )}
            <View style={styles.notes}>
              <OfflineChip offline={offline} />
              {Option.match(reading, {
                onNone: () => null,
                onSome: (value) => <HomeworkRefusals accountId={accountId} reading={value} />,
              })}
            </View>
            {/* A locked device may hold no reading yet, as before the notebook row arrived. */}
            {locked ? (
              <BlueNote title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />
            ) : null}
            {isFirst || stood ? (
              <FirstHomework
                leaves={!isFirst}
                points={
                  add !== undefined &&
                  // On the menu's line the plus is outside this page.
                  line === undefined &&
                  Option.exists(
                    reading,
                    ({ refusals, replaced }) => refusals.length + replaced.length === 0,
                  )
                }
              />
            ) : null}
          </View>
        }
        data={isFirst ? [] : lines}
        keyExtractor={({ key }) => key}
        renderItem={({ item: { key, line, motion } }) => (
          <View style={styles.column}>
            <HomeworkLine
              lineKey={key}
              line={line}
              motion={motion}
              today={today}
              headed
              evening={evening}
              onTick={onTick}
              onPass={onPass}
              onOpen={onOpen}
              chosen={
                beside === undefined || line._tag !== "Row"
                  ? undefined
                  : line.source.id === beside.chosen
              }
            />
          </View>
        )}
        // About five screens of rows: enough to scroll without blank space, few enough that a year
        // of homework stays a few thousand elements on the web.
        windowSize={5}
      />
      {layer}
      {line === undefined ? null : (
        <>
          <View style={[styles.strip, { height: bars, backgroundColor: color.panel }]} />
          <MenuLine
            line={line}
            edge={edge}
            title={above}
            onBack={onBack}
            color={white}
            titleColor={white}
            right={add === undefined || cornerTaken ? null : <Glyph {...add} color={white} />}
          />
        </>
      )}
    </>
  );
}

// The blue is dark in both schemes, so its text is white.
const white = "#FFFFFF";

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: Tokens.space.xxxl + Tokens.space.xxxl },
  grow: { flexGrow: 1 },
  column: { width: "100%", maxWidth: Tokens.layout.contentMaxWidth, alignSelf: "center" },
  bar: { paddingHorizontal: Tokens.layout.margin },
  strip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
  title: { paddingHorizontal: Tokens.layout.margin },
  // On the line of the list's title, as below the bar of its own page.
  lower: { marginTop: Tokens.space.lg },
  // Its turned corner stays clear of the list's last row above it.
  apart: { marginTop: Tokens.space.xl },
  // As wide as on its own page.
  sheet: { width: "100%", maxWidth: sheetWidth, alignSelf: "center" },
  notes: { gap: Tokens.space.lg, paddingHorizontal: Tokens.layout.margin },
});

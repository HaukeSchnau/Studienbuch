import { useAtomValue } from "@effect/atom-react";
import { BlueNote } from "@stu/domain-ui/homework/BlueNote";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { HomeworkLine } from "@stu/domain-ui/homework/HomeworkLine";
import { HomeworkTitle } from "@stu/domain-ui/homework/HomeworkTitle";
import { useHomeworkList } from "@stu/domain-ui/homework/useHomeworkList";
import { Icon, type IconName } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useKeptRows } from "@stu/ui/useKeptFocus";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useIsFocused, useRouter } from "expo-router";
import { FlatList, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { heroTop } from "../../ui/HeroScreen.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkRefusals } from "./HomeworkRefusals.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { HomeworkUndo } from "./HomeworkUndo.tsx";
import { useToggle } from "./useToggle.ts";

/**
 * "Hausaufgaben", the Übersicht's blue panel as a whole page: every homework by when it is due, and
 * what is done below, whose box opens it again.
 */
export function HomeworkListScreen() {
  const { color } = Theme.useTheme();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => (
      <View style={[styles.screen, { backgroundColor: color.panel }]}>
        <TopStatusBar style="light" />
        <AccountList accountId={accountId} />
        <HomeworkUndo accountId={accountId} />
      </View>
    ),
  });
}

function AccountList({ accountId }: { readonly accountId: string }) {
  const status = useAtomValue(HomeworkState.screen(accountId));

  return Option.isNone(status) ? null : <Page accountId={accountId} screen={status.value} />;
}

function Page({
  accountId,
  screen,
}: {
  readonly accountId: string;
  readonly screen: HomeworkState.Screen;
}) {
  const { today, locked, readable, offline, reading } = screen;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const onFeel = useHaptics();
  const visible = useIsFocused();
  const reader = useAtomValue(screenReaderOn);
  const evening = useAtomValue(HomeworkState.evening(accountId));
  const onToggle = useToggle(accountId);

  const { lines, layer, onTick, onPass } = useHomeworkList({
    homework: HomeworkState.known(screen),
    today,
    scope: "all",
    onToggle,
    onFeel,
    visible,
    reader,
  });

  const kept = useKeptRows(lines, ({ line }, key) => line._tag === "Row" && line.source.id === key);

  const onOpen = useStableCallback((id: string) => router.push(HomeworkRoutes.detail(id)));

  return (
    <>
      <FlatList
        ref={kept.ref}
        onScrollToIndexFailed={kept.onScrollToIndexFailed}
        style={styles.screen}
        // On iOS the content then ends above the tab bar, and starts below the status bar.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          { paddingTop: heroTop(insets.top, Tokens.space.lg) },
        ]}
        ListHeaderComponent={
          <View style={styles.column}>
            <View style={styles.bar}>
              <Glyph label="Zurück" icon="back" onPress={() => Navigate.back(router, "/")} />
              {readable ? (
                <Glyph
                  label="Hausaufgabe hinzufügen"
                  icon="plus"
                  onPress={() => router.push(HomeworkRoutes.add)}
                />
              ) : null}
            </View>
            <HomeworkTitle
              variant="screen"
              size={32}
              room={Math.min(width, Tokens.layout.contentMaxWidth) - 2 * Tokens.layout.margin}
              accessibilityRole="header"
              style={styles.title}
            />
            <View style={styles.notes}>
              <OfflineChip offline={offline} />
              {Option.match(reading, {
                onNone: () => null,
                onSome: (value) => (
                  <HomeworkRefusals
                    accountId={accountId}
                    reading={value}
                    readable={readable}
                    today={today}
                  />
                ),
              })}
            </View>
            {/* A locked device may hold no reading yet, as before the notebook row arrived. */}
            {locked ? (
              <BlueNote title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />
            ) : null}
          </View>
        }
        data={lines}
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
            />
          </View>
        )}
        // About five screens of rows: enough to scroll without blank space, few enough that a year
        // of homework stays a few thousand elements on the web.
        windowSize={5}
      />
      {layer}
    </>
  );
}

function Glyph({
  label,
  icon,
  onPress,
}: {
  readonly label: string;
  readonly icon: IconName;
  readonly onPress: () => void;
}) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.glyph}
    >
      <Icon name={icon} color={white} size={28} />
    </Press>
  );
}

// The blue is dark in both schemes, so its text is white.
const white = "#FFFFFF";

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: Tokens.space.xxxl + Tokens.space.xxxl },
  column: { width: "100%", maxWidth: Tokens.layout.contentMaxWidth, alignSelf: "center" },
  // The glyphs' drawn edges stand on the margin, their targets reach past it.
  bar: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: Tokens.layout.margin - Tokens.space.md,
  },
  glyph: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  title: { paddingHorizontal: Tokens.layout.margin },
  notes: { gap: Tokens.space.lg, paddingHorizontal: Tokens.layout.margin },
});

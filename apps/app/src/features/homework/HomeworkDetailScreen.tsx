import { useAtomValue } from "@effect/atom-react";
import { sheetWidth } from "@stu/domain-ui/homework/HomeworkSheet";
import { PageBar } from "@stu/ui/PageBar";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHeroTop } from "../../ui/HeroScreen.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { TopStatusBar } from "../../ui/TopStatusBar.tsx";
import { OfflineChip } from "../device-status/OfflineChip.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkRefusals } from "./HomeworkRefusals.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { useBesideList } from "./useChosen.ts";
import { useHomeworkSheet } from "./useHomeworkSheet.tsx";

/**
 * One homework's page, opened from a card or a row: the homework as a sheet of paper on the panel's
 * blue, to mark done, edit or delete. Where two pages fit, it stands beside the list, whose screen has
 * both.
 */
export function HomeworkDetailScreen() {
  const { color } = Theme.useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();

  useBesideList(id);

  return (
    <View style={[styles.screen, { backgroundColor: color.panel }]}>
      <TopStatusBar style="light" />
      {Option.match(KeysState.useAccountId(), {
        onNone: () => null,
        onSome: (accountId) => <AccountDetail accountId={accountId} id={id} />,
      })}
    </View>
  );
}

function AccountDetail({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const status = useAtomValue(HomeworkState.screen(accountId));

  return Option.isNone(status) ? null : (
    <Page accountId={accountId} id={id} screen={status.value} />
  );
}

function Page({
  accountId,
  id,
  screen,
}: {
  readonly accountId: string;
  readonly id: string;
  readonly screen: HomeworkState.Screen;
}) {
  const { offline, reading } = screen;
  const { color } = Theme.useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const top = useHeroTop(Tokens.space.lg);
  const back = () => Navigate.back(router, HomeworkRoutes.list);
  const { sheet, dialog, editable } = useHomeworkSheet({ accountId, id, screen, back });

  return (
    <>
      <ScrollView
        style={styles.screen}
        // On iOS the content then ends above the tab bar, and starts below the status bar.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingTop: top }]}
      >
        <View style={styles.column}>
          <View style={styles.bar}>
            <PageBar
              color={white}
              onBack={back}
              action={
                !editable
                  ? undefined
                  : {
                      label: "Bearbeiten",
                      icon: "edit",
                      onPress: () => router.push(HomeworkRoutes.edit(id)),
                    }
              }
            />
          </View>
          <View style={styles.notes}>
            <OfflineChip offline={offline} />
            {Option.match(reading, {
              // A locked device may hold no reading yet, as before the notebook row arrived.
              onNone: () => null,
              onSome: (value) => <HomeworkRefusals accountId={accountId} reading={value} />,
            })}
          </View>
          <View style={styles.sheet}>{sheet}</View>
        </View>
      </ScrollView>
      {/* The white sheet scrolls under the status bar, whose words are white. */}
      <View style={[styles.statusStrip, { height: insets.top, backgroundColor: color.panel }]} />
      {dialog}
    </>
  );
}

// The blue is dark in both schemes, so its text is white.
const white = "#FFFFFF";

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: Tokens.space.xxl, overflow: "hidden" },
  column: {
    width: "100%",
    maxWidth: sheetWidth + 2 * Tokens.layout.margin,
    alignSelf: "center",
    paddingHorizontal: Tokens.layout.margin,
  },
  bar: { flexDirection: "row" },
  notes: { gap: Tokens.space.lg },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, pointerEvents: "none" },
  sheet: { marginTop: Tokens.space.md },
});

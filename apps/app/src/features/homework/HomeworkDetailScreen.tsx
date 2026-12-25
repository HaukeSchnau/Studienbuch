import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { HomeworkDetail } from "@stu/domain-ui/homework/HomeworkDetail";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { PanelScreen } from "../../ui/PanelScreen.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { HomeworkRefusals } from "./HomeworkRefusals.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";

/**
 * One homework's page, opened from a card or a row: its whole title and text, done or open, and
 * the ways to edit and delete it. Delete asks first: the system's alert on the phones, our dialog
 * on the web.
 */
export function HomeworkDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountDetail accountId={accountId} id={id} />,
  });
}

function AccountDetail({ accountId, id }: { readonly accountId: string; readonly id: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const status = useAtomValue(HomeworkState.screen(accountId));
  const toggle = useAtomSet(HomeworkState.setDone(accountId));
  const remove = useAtomSet(HomeworkState.remove(accountId));
  // No new question while the notebook is locked, and on the web an open one closes.
  const confirm = useConfirm(Option.exists(status, (current) => current.readable));

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.panel }]} />;
  }

  const { today, locked, readable, offline, reading } = status.value;
  const back = () => Navigate.back(router, HomeworkRoutes.list);

  return (
    <PanelScreen title="Hausaufgaben" onBack={back} status={<OfflineChip offline={offline} />}>
      {Option.match(reading, {
        // A locked device may hold no reading yet, as before the notebook row arrived.
        onNone: () =>
          locked ? (
            <Notice title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />
          ) : null,
        onSome: (value) => {
          const homework = value.homework.find((each) => each.id === id);

          const askToDelete = async () => {
            const answer = await confirm.ask(deleteQuestion);

            if (answer !== "proceed") return;

            back();
            remove({ notebook: value.notebook, id });
          };

          const allHomework = (
            <Button
              small
              kind="action"
              label="Alle Hausaufgaben"
              onPress={() => router.replace(HomeworkRoutes.list)}
            />
          );

          return (
            <View style={styles.content}>
              <HomeworkRefusals accountId={accountId} reading={value} />
              {locked ? (
                <Notice title={HomeworkItem.locked.title} text={HomeworkItem.locked.text} />
              ) : !readable ? null : homework === undefined ? (
                value.refusals.some((each) => RefusedEntries.isAbout(each, id)) ? (
                  <View style={styles.wayBack}>{allHomework}</View>
                ) : (
                  <Notice
                    title="Diese Hausaufgabe gibt es nicht mehr"
                    text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
                    action={allHomework}
                  />
                )
              ) : (
                <HomeworkDetail
                  detail={HomeworkItem.detail(homework, today)}
                  onToggle={(done) =>
                    toggle({ notebook: value.notebook, id, doneOn: done ? today : undefined })
                  }
                  onEdit={() => router.push(HomeworkRoutes.edit(id))}
                  onDelete={() => void askToDelete()}
                />
              )}
            </View>
          );
        },
      })}
      {confirm.dialog}
    </PanelScreen>
  );
}

// It names no homework: the student is on its page, and the phones' system alert, which the app
// can't close, would otherwise keep its title on screen after the notebook locks.
const deleteQuestion: Question = {
  title: "Hausaufgabe löschen?",
  paragraphs: ["Sie verschwindet auf allen deinen Geräten."],
  proceed: "Löschen",
};

function Notice({
  title,
  text,
  action,
}: {
  readonly title: string;
  readonly text: string;
  readonly action?: ReactNode;
}) {
  const { color } = Theme.useTheme();

  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Text variant="headline" weight="bold" style={styles.center}>
        {title}
      </Text>
      <Text variant="subhead" style={[styles.center, { color: color.inkSoft }]}>
        {text}
      </Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  content: { gap: Tokens.space.lg },
  wayBack: { alignItems: "flex-start" },
  notice: { alignItems: "center", gap: Tokens.space.sm, paddingVertical: Tokens.space.xl },
  center: { textAlign: "center" },
});

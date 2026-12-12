import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import {
  HomeworkLine,
  HomeworkLocked,
  type Line,
  lineKey,
  useHomeworkLines,
} from "@stu/domain-ui/homework/HomeworkList";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { PanelScreen } from "../../ui/PanelScreen.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { HomeworkRefusals } from "./HomeworkRefusals.tsx";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { OfflineChip } from "../device-status/OfflineChip.tsx";

/**
 * "Alle" from the Übersicht's panel: every homework in "Offen" and "Erledigt" on the blue page of
 * homework, with "+" for a new one.
 */
export function HomeworkListScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountList accountId={accountId} />,
  });
}

function AccountList({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const status = useAtomValue(HomeworkState.screen(accountId));
  const toggle = useAtomSet(HomeworkState.setDone(accountId));

  const shown = Option.flatMap(status, (value) =>
    value.readable
      ? Option.map(value.reading, (reading) => ({ ...value, reading }))
      : Option.none(),
  );

  const lines = useHomeworkLines(
    Option.getOrUndefined(Option.map(shown, ({ reading }) => HomeworkItem.list(reading.homework))),
  );

  // One identity each, so a row renders again only when its homework changed.
  const onToggle = useStableCallback((id: string, done: boolean) => {
    if (Option.isNone(shown)) return;

    const { reading, today } = shown.value;

    toggle({ notebook: reading.notebook, id, doneOn: done ? today : undefined });
  });

  const onOpen = useStableCallback((id: string) => router.push(HomeworkRoutes.detail(id)));

  const onAdd = useStableCallback(() => router.push(HomeworkRoutes.add));

  if (Option.isNone(status)) {
    return <View style={[styles.blank, { backgroundColor: color.panel }]} />;
  }

  const { today, locked, readable, offline, reading } = status.value;
  const add = readable ? onAdd : undefined;

  return (
    <PanelScreen
      title="Hausaufgaben"
      onBack={() => Navigate.back(router, "/")}
      action={
        add === undefined
          ? undefined
          : { label: "Hausaufgabe hinzufügen", icon: "plus", onPress: add }
      }
      status={<OfflineChip offline={offline} />}
      rows={
        Option.isSome(shown)
          ? {
              data: lines,
              keyOf: lineKey,
              render: (line: Line) => (
                <HomeworkLine
                  line={line}
                  today={today}
                  onToggle={onToggle}
                  onOpen={onOpen}
                  onAdd={add}
                />
              ),
            }
          : undefined
      }
    >
      {Option.match(reading, {
        onNone: () => null,
        onSome: (value) => (
          <View style={styles.refusals}>
            <HomeworkRefusals
              accountId={accountId}
              reading={value}
              readable={readable}
              today={today}
            />
            {/* The gap below the last card, and none without cards. */}
            <View />
          </View>
        ),
      })}
      {/* A locked device may hold no reading yet, as before the notebook row arrived. */}
      {locked ? <HomeworkLocked /> : null}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  refusals: { gap: Tokens.space.lg },
});

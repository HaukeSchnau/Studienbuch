import { useAtomValue } from "@effect/atom-react";
import { HomeworkPanel } from "@stu/domain-ui/homework/HomeworkPanel";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import type { StyleProp, ViewStyle } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";
import { HomeworkState } from "./HomeworkState.ts";
import { useSeen } from "./useSeen.ts";
import { useToggle } from "./useToggle.ts";

/** Homework on the Übersicht: the blue panel with what is open. `HomeworkUndo` belongs beside it. */
export function HomeworkOverview({
  accountId,
  style,
}: {
  readonly accountId: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const router = useRouter();
  const haptic = useHaptics();
  const seen = useSeen();
  const status = useAtomValue(HomeworkState.screen(accountId));
  const evening = useAtomValue(HomeworkState.evening(accountId));
  const onToggle = useToggle(accountId);

  if (Option.isNone(status)) return null;

  const { today, locked, readable } = status.value;

  return (
    <HomeworkPanel
      homework={HomeworkState.known(status.value)}
      ever={HomeworkState.ever(status.value)}
      today={today}
      evening={evening}
      locked={locked}
      onToggle={onToggle}
      onFeel={haptic}
      seen={seen}
      onOpen={(id) => router.push(HomeworkRoutes.detail(id))}
      onAll={() => router.push(HomeworkRoutes.list)}
      onAdd={readable ? () => router.push(HomeworkRoutes.add) : undefined}
      style={style}
    />
  );
}

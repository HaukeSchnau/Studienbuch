import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";

import { HomeworkState } from "./HomeworkState.ts";

/** Marks a homework done today, or opens it again. One identity, so a row draws only when it changed. */
export function useToggle(accountId: string) {
  const status = useAtomValue(HomeworkState.screen(accountId));
  const toggle = useAtomSet(HomeworkState.setDone(accountId));

  return useStableCallback((id: string, done: boolean) => {
    const held = Option.flatMap(status, ({ reading, today }) =>
      Option.map(reading, ({ notebook }) => ({ notebook, today })),
    );

    if (Option.isNone(held)) return;

    const { notebook, today } = held.value;

    toggle({ notebook, id, doneOn: done ? today : undefined });
  });
}

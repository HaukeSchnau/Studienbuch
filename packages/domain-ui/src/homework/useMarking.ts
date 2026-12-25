import { useConfetti } from "@stu/ui/useConfetti";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, useEffect, useRef } from "react";
import type { View } from "react-native";

import type { HomeworkDetailProps } from "./HomeworkDetail.tsx";
import { confetti } from "./useHomeworkList.tsx";

/**
 * What happens as one homework's sheet is marked done or opened again: the haptic, and the confetti
 * from `box`. A finger that pushes the sheet and one that taps the box may ask for the same at once, so
 * only the first counts. Draw `layer` above the sheet.
 */
export function useMarking({
  detail,
  onMark,
  onFeel,
}: Pick<HomeworkDetailProps, "detail" | "onMark" | "onFeel">) {
  const box = useRef<ComponentRef<typeof View>>(null);
  const { burst, layer } = useConfetti();
  const done = useRef(detail.done);

  useEffect(() => {
    done.current = detail.done;
  });

  const mark = useStableCallback((next: boolean) => {
    if (done.current === next) return;

    done.current = next;

    if (next) {
      onFeel("success");
      burst(box, { colors: confetti(detail), count: 34, power: 1.1 });
    } else {
      onFeel("light");
    }

    onMark(next);
  });

  return { box, mark, layer };
}

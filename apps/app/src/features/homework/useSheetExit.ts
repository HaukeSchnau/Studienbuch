import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { lingers } from "@stu/domain-ui/homework/useHomeworkList";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useRef, useState } from "react";

export interface SheetExit {
  /** Leaves the page. */
  readonly back: () => void;
  /** Whether the notebook can be read, and holds the homework as done. */
  readonly shown: { readonly readable: boolean; readonly done: boolean };
  /** A screen reader is on. Its student hears the tick and stays, as with a ticked row. */
  readonly reader: boolean;
}

/**
 * How a homework's page closes by itself: a moment after the homework was marked done, or once its
 * deleted sheet has fallen. It calls `back` once at most, and not at all when the student has already
 * gone somewhere else, or when the page shows something else by then, such as that the notebook locked.
 */
export function useSheetExit({ back, shown, reader }: SheetExit) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [falling, setFalling] = useState<HomeworkItem.Detail | undefined>(undefined);
  const focused = useIsFocused();
  const still = useReducedMotion();

  const leave = useStableCallback(() => {
    if (shown.done) back();
  });

  // A notebook that locks takes the falling sheet away, and it doesn't fall again once it opens.
  if (falling !== undefined && !shown.readable) setFalling(undefined);

  const stay = useStableCallback(() => clearTimeout(timer.current));

  useFocusEffect(useStableCallback(() => stay));

  return {
    /** The homework was marked done, or opened again, which stays. */
    marked: (done: boolean) => {
      stay();

      if (done && !reader) timer.current = setTimeout(leave, still ? calm : lingers.done);
    },
    stay,
    /** The deleted homework, which the notebook no longer holds, while its sheet falls. */
    falling,
    fall: setFalling,
    onGone: () => {
      if (focused) back();
      else setFalling(undefined);
    },
  };
}

/** Milliseconds a done homework is seen where nothing draws itself. */
const calm = 500;

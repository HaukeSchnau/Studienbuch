import type { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import { lingers } from "@stu/domain-ui/homework/useHomeworkList";
import type { Way } from "@stu/ui/Drop";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";

export interface SheetExit {
  /** Leaves the page, whose homework is done or was deleted. */
  readonly back: (deleted: boolean) => void;
  /** Whether the notebook can be read, and holds the homework as done. */
  readonly shown: { readonly readable: boolean; readonly done: boolean };
  /** A screen reader is on. Its student hears the tick and stays, as with a ticked row. */
  readonly reader: boolean;
  /**
   * On a sheet beside its list: where it flies once it is done, also when its row was ticked, and then
   * calls `back` for the next one. `undefined` while no other homework is open, so it stays.
   */
  readonly beside?: { readonly flies: Way | undefined } | undefined;
}

/**
 * How a homework's page closes by itself: a moment after the homework was marked done, or once its
 * deleted sheet has fallen. It calls `back` once at most, and not at all when the student has already
 * gone somewhere else, or when the page shows something else by then, such as that the notebook locked.
 */
export function useSheetExit({ back, shown, reader, beside }: SheetExit) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [flying, setFlying] = useState<Way | undefined>(undefined);
  const [falling, setFalling] = useState<HomeworkItem.Detail | undefined>(undefined);
  const focused = useIsFocused();
  const still = useReducedMotion();

  const leave = useStableCallback(() => {
    if (!shown.done) return;

    if (beside === undefined) back(false);
    else setFlying(beside.flies);
  });

  // A notebook that locks takes the falling sheet away, and it doesn't fall again once it opens.
  if (falling !== undefined && !shown.readable) setFalling(undefined);

  const stay = useStableCallback(() => clearTimeout(timer.current));

  useFocusEffect(useStableCallback(() => stay));

  const marked = useStableCallback((done: boolean) => {
    stay();

    if (done && !reader) timer.current = setTimeout(leave, still ? calm : lingers.done);
  });

  const before = useRef(shown.done);

  // Its row beside it ticks it as well.
  useEffect(() => {
    if (before.current === shown.done) return;

    before.current = shown.done;

    if (beside !== undefined) marked(shown.done);
  }, [shown.done, beside, marked]);

  return {
    /** The homework was marked done, or opened again, which stays. */
    marked,
    stay,
    /** The deleted homework, which the notebook no longer holds, while its sheet falls. */
    falling,
    fall: setFalling,
    /** How the sheet leaves the page now. */
    leaves: falling === undefined ? flying : ("aside" as const),
    onGone: () => {
      setFlying(undefined);

      if (focused) back(falling !== undefined);
      else setFalling(undefined);
    },
  };
}

/** Milliseconds a done homework is seen where nothing draws itself. */
const calm = 500;

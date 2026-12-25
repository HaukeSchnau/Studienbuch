import { useEffect, useState } from "react";

/** How long a choice takes to fold up, in ms (`Fold`'s spring), before it goes. */
const folds = 600;

export interface Opened {
  readonly key: string;
  /** The student is in two of its courses, so each is a box to tick. */
  readonly two: boolean;
  /** It was taken as it opened, so it offers to leave it or to add a second course. */
  readonly taken: boolean;
  /**
   * The fold it lies in. Another subject of the same row takes over the open one, so its courses take
   * the others' place instead of folding out anew.
   */
  readonly fold: number;
}

/** Where the focus goes after a press: into the choice that opened, or back to its sticker. */
interface Focus {
  readonly key: string;
  readonly to: "courses" | "sticker";
}

/**
 * Which subject's courses are unfolded: one at a time. The one before stays mounted while it folds up
 * (`closing`). `focus` holds only for that long after a press, so what the school's offer moves about
 * later never takes the focus from what the student is doing.
 */
export function useOpenSubject() {
  const [opened, setOpened] = useState<Opened | undefined>(undefined);
  const [closing, setClosing] = useState<Opened | undefined>(undefined);
  const [focus, setFocus] = useState<Focus | undefined>(undefined);

  useEffect(() => {
    if (closing === undefined && focus === undefined) return;

    const timer = setTimeout(() => {
      setClosing(undefined);
      setFocus(undefined);
    }, folds);

    return () => clearTimeout(timer);
  }, [closing, focus]);

  return {
    opened,
    closing,
    focus,
    open: (next: Opened) => {
      setClosing(opened?.key === next.key ? undefined : opened);
      setOpened(next);
      setFocus({ key: next.key, to: "courses" });
    },
    /** `chosen` when a choice closes it, so the focus has to leave what goes. */
    close: (chosen: boolean) => {
      setClosing(opened);
      setOpened(undefined);
      setFocus(chosen && opened !== undefined ? { key: opened.key, to: "sticker" } : undefined);
    },
  };
}

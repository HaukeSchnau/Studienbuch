import { useState } from "react";

import type { HomeworkInput } from "./HomeworkInput.ts";

/**
 * What the sheet shows of its `draft`, and whether it is `closing`. A draft that was sent empties as it
 * is saved or dropped. The sheet then keeps showing what it held until it is gone, and is `done`: what
 * is still typed would bring the whole draft back.
 */
export function useEntered(draft: HomeworkInput.Draft) {
  const [sent, setSent] = useState<HomeworkInput.Draft>();
  const [closing, setClosing] = useState(false);

  // An edit saved without a change sends an empty draft, which says nothing by staying empty.
  const taken =
    sent !== undefined && Object.keys(sent).length > 0 && Object.keys(draft).length === 0;

  return {
    touched: taken ? sent : draft,
    closing,
    done: closing || taken,
    /** `undefined` once the sheet stays open after all. */
    send: setSent,
    close: () => setClosing(true),
  };
}

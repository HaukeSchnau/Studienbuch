import { useState } from "react";

import type { HomeworkInput } from "./HomeworkInput.ts";

/**
 * What the sheet shows of its `draft`, and whether it is `closing`. A draft that was `sent` empties as
 * it is saved or dropped, and the sheet still sliding away then keeps what it held.
 */
export function useEntered(draft: HomeworkInput.Draft) {
  const [sent, setSent] = useState<HomeworkInput.Draft>();
  const [closing, setClosing] = useState(false);

  return {
    touched: sent !== undefined && Object.keys(draft).length === 0 ? sent : draft,
    closing,
    send: setSent,
    close: () => setClosing(true),
  };
}

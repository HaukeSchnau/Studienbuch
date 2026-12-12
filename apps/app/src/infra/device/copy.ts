import { useEffect, useRef, useState } from "react";

import { writeText } from "./clipboard.ts";

// Each copy takes the last line away for this long before it shows its own, so a repeat press
// changes the line and a screen reader reads it again. Android sends a live region's changes at
// most every 100 ms, so a shorter gap could fold the two into none.
const gapMs = 300;

/** Copies a text to the clipboard, and says what the last copy on this screen did. */
export function useCopy() {
  const [outcome, setOutcome] = useState<"copied" | "failed">();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (next: "copied" | "failed") => {
    clearTimeout(timer.current);
    setOutcome(undefined);
    timer.current = setTimeout(() => setOutcome(next), gapMs);
  };

  return {
    outcome,
    copy: (text: string) =>
      void writeText(text).then(
        () => show("copied"),
        () => show("failed"),
      ),
  };
}

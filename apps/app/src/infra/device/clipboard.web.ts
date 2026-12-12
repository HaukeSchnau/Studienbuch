import { useState } from "react";

/** Copies a text to the browser's clipboard, and says what the last copy on this screen did. */
export function useCopy() {
  const [outcome, setOutcome] = useState<"copied" | "failed">();

  return {
    outcome,
    // Outside a secure context `navigator.clipboard` is missing, so the copy fails.
    copy: (text: string) =>
      void Promise.resolve()
        .then(() => navigator.clipboard.writeText(text))
        .then(
          () => setOutcome("copied"),
          () => setOutcome("failed"),
        ),
  };
}

import { useState } from "react";

/** Copies a text to the browser's clipboard, and says whether it did on this screen since it opened. */
export function useCopy() {
  const [copied, setCopied] = useState(false);

  return {
    copied,
    // Outside a secure context `navigator.clipboard` is missing, so the copy fails and says nothing.
    copy: (text: string) =>
      void Promise.resolve()
        .then(() => navigator.clipboard.writeText(text))
        .then(
          () => setCopied(true),
          () => setCopied(false),
        ),
  };
}

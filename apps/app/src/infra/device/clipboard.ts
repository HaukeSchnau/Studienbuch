import { useState } from "react";
// React Native still links Clipboard's native modules. The package it moved to would change the
// native fingerprint, which holds the phones' updates for a store build.
import { Clipboard } from "react-native";

/** Copies a text to the system clipboard, and says what the last copy on this screen did. */
export function useCopy() {
  const [outcome, setOutcome] = useState<"copied" | "failed">();

  return {
    outcome,
    copy: (text: string) => {
      Clipboard.setString(text);
      setOutcome("copied");
    },
  };
}

import { useState } from "react";
// React Native still links Clipboard's native modules, and react-native-web maps it. The package it
// moved to would change the native fingerprint, which holds the phones' updates for a store build.
import { Clipboard } from "react-native";

/**
 * Copies a text to the system clipboard on all three platforms, and says whether it did on this
 * screen since it opened.
 */
export function useCopy() {
  const [copied, setCopied] = useState(false);

  return {
    copied,
    copy: (text: string) => {
      Clipboard.setString(text);
      setCopied(true);
    },
  };
}

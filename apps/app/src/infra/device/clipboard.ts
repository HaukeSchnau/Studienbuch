// React Native still links Clipboard's native modules. The package it moved to would change the
// native fingerprint, which holds the phones' updates for a store build.
import { Clipboard } from "react-native";

/** Puts a text on the system clipboard. */
export const writeText = (text: string) => Promise.resolve().then(() => Clipboard.setString(text));

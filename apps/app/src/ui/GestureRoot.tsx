import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

/** The view every gesture on the phones is read in, around the whole app. */
export function GestureRoot({ children }: { readonly children: ReactNode }) {
  return <GestureHandlerRootView style={styles.root}>{children}</GestureHandlerRootView>;
}

const styles = StyleSheet.create({ root: { flex: 1 } });

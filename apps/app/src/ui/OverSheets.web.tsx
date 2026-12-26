/// <reference lib="dom" />
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { createPortal } from "react-dom";

/** OverSheets.tsx on the web, last in the page and so over the web's own sheets, which are there too. */
export function OverSheets({ children }: { readonly children: ReactNode }) {
  return createPortal(<View style={styles.layer}>{children}</View>, document.body);
}

const styles = StyleSheet.create({
  // Over react-native-web's Modal, which stands at 9999, and never wider than the window.
  layer: {
    position: "fixed",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 10_000,
    overflow: "hidden",
    pointerEvents: "none",
  },
});

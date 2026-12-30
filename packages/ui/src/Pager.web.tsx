import { StyleSheet, View } from "react-native";

import type { PagerProps } from "./Pager.tsx";
import { drawn, type Ends, turning } from "./paging.ts";
import { usePaging } from "./usePaging.web.ts";
import { useSettled } from "./useSettled.ts";

declare module "react-native" {
  // What React Native for the web passes on to the browser.
  interface ViewProps {
    readonly inert?: boolean;
  }

  // Written as in SignatureField, since TypeScript wants both alike.
  interface ViewStyle {
    touchAction?: string;
  }
}

const open: Ends = { before: true, after: true };

/** Pager.tsx on the web, with pointer events and CSS transitions, so the web loads no Reanimated. */
export function Pager({ page, ends = open, onTurn, onTouch, render, style }: PagerProps) {
  const [settled, settle] = useSettled(page, turning);

  const { window, track } = usePaging(page, ends, onTurn, (going) => {
    settle(going);
    onTouch?.();
  });

  return (
    <View style={[styles.window, style]} {...window}>
      <View ref={track} style={styles.track}>
        {drawn(page, settled, ends).map((each) => (
          <View
            key={each}
            // Off screen, so neither Tab nor a screen reader reaches it.
            inert={each !== page}
            style={[styles.page, { left: `${String(each * 100)}%` }]}
          >
            {render(each)}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down stay with the browser's scrolling, and a mouse moves the pages instead of selecting.
  window: { overflow: "hidden", touchAction: "pan-y", userSelect: "none" },
  track: { flex: 1 },
  page: { position: "absolute", top: 0, bottom: 0, width: "100%" },
});

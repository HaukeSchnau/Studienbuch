import { StyleSheet, View } from "react-native";

import type { PagerProps } from "./Pager.tsx";
import type { Ends } from "./paging.ts";
import { usePaging } from "./usePaging.web.ts";

declare module "react-native" {
  // What React Native for the web passes on to the browser.
  interface ViewProps {
    readonly inert?: boolean;
  }

  interface ViewStyle {
    readonly touchAction?: "pan-y";
  }
}

const open: Ends = { before: true, after: true };

/** Pager.tsx on the web, with pointer events and CSS transitions, so the web loads no Reanimated. */
export function Pager({ page, ends = open, onTurn, render, style }: PagerProps) {
  const { window, track } = usePaging(page, ends, onTurn);

  return (
    <View style={[styles.window, style]} {...window}>
      <View ref={track} style={styles.track}>
        {[page - 1, page, page + 1].map((each) =>
          (each < page && !ends.before) || (each > page && !ends.after) ? null : (
            <View
              key={each}
              // Off screen, so neither Tab nor a screen reader reaches it.
              inert={each !== page}
              style={[styles.page, { left: `${String(each * 100)}%` }]}
            >
              {render(each)}
            </View>
          ),
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down stay with the browser's scrolling.
  window: { overflow: "hidden", touchAction: "pan-y" },
  track: { flex: 1 },
  page: { position: "absolute", top: 0, bottom: 0, width: "100%" },
});

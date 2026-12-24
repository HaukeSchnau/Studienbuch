import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import type { Ends } from "./paging.ts";
import { usePaging } from "./usePaging.ts";

export interface PagerProps {
  /** The shown page's number, such as a week's. The page before it is one less. */
  readonly page: number;
  /** Whether a page lies before and after. Without one the pages follow the finger a quarter. */
  readonly ends?: Ends;
  /** The finger, or a trackpad, turned to this page. Set `page` to it. */
  readonly onTurn: (page: number) => void;
  /** Draws a page. The neighbours of the shown one are drawn too, for the finger to pull in. */
  readonly render: (page: number) => ReactNode;
  /** The pager has no height of its own: give it one, or `flex: 1`. */
  readonly style?: StyleProp<ViewStyle>;
}

const open: Ends = { before: true, after: true };

/**
 * Pages side by side that follow the finger and settle with its speed, such as Meine Woche's weeks.
 * A page turns after 24 % of the width, the finger's speed counted (paging.ts). A new `page` from
 * outside, as from the arrows, springs there too. Up and down stay with the scroll view around it.
 * Give the screen buttons that turn as well: a swipe alone leaves out keyboards and screen readers.
 */
export function Pager({ page, ends = open, onTurn, render, style }: PagerProps) {
  const { pan, track, width, onLayout } = usePaging(page, ends, onTurn);

  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.window, style]} onLayout={onLayout}>
        {width === undefined ? null : (
          <Animated.View style={[styles.track, track]}>
            {[page - 1, page, page + 1].map((each) =>
              (each < page && !ends.before) || (each > page && !ends.after) ? null : (
                <View
                  key={each}
                  aria-hidden={each !== page}
                  style={[styles.page, { left: each * width, width }]}
                >
                  {render(each)}
                </View>
              ),
            )}
          </Animated.View>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  window: { overflow: "hidden" },
  track: { flex: 1 },
  page: { position: "absolute", top: 0, bottom: 0 },
});

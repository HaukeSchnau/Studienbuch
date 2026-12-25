import type { ReactNode } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { drawn, type Ends, turning } from "./paging.ts";
import { usePaging } from "./usePaging.ts";
import { useSettled } from "./useSettled.ts";

export interface PagerProps {
  /** The shown page's number, such as a week's. The page before it is one less. */
  readonly page: number;
  /** Whether a page lies before and after. Without one the pages follow the finger a quarter. */
  readonly ends?: Ends;
  /** The finger, or a trackpad, turned to this page. Set `page` to it. */
  readonly onTurn: (page: number) => void;
  /** A finger touched the pages and may move them next. */
  readonly onTouch?: () => void;
  /**
   * Draws a page. The neighbours of the shown one are drawn too, for the finger to pull in, once the
   * pages have come to rest.
   */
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
export function Pager({ page, ends = open, onTurn, onTouch, render, style }: PagerProps) {
  const [settled, settle] = useSettled(page, turning);

  // The next swipe can begin while the last turn still settles, or before its page even shows, and
  // pulls in the page after that.
  const { pan, window, track, width, onLayout } = usePaging(page, ends, onTurn, (going) => {
    settle(going);
    onTouch?.();
  });

  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.window, style]} onLayout={onLayout} {...window}>
        {width === undefined ? null : (
          <Animated.View style={[styles.track, track]}>
            {drawn(page, settled, ends).map((each) => (
              <View
                key={each}
                // Always a view of its own. Hiding it would otherwise make it one in the middle of a
                // turn, and move everything it holds into it.
                collapsable={false}
                aria-hidden={each !== page}
                style={[styles.page, { left: each * width, width }]}
              >
                {render(each)}
              </View>
            ))}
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

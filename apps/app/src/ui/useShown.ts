import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { type ComponentRef, useContext, useEffect, useRef } from "react";
import type { View } from "react-native";

import { Scroll } from "./scroll-around.ts";
import { toShow } from "./showing.ts";

/**
 * A ref for something that opens inside a step. `after` milliseconds after it `arrives`, once it has
 * its room, the step scrolls until all of it shows, unless it closed by then.
 */
export function useShown(arrives: boolean, after: number) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const scroll = useContext(Scroll);
  const still = useReducedMotion();

  useEffect(() => {
    if (!arrives) return;

    const timer = setTimeout(() => {
      const view = scroll.current;
      const content = view?.getInnerViewRef();

      if (view === null || content === null || content === undefined) return;

      // Where it lies in the content says how far the content is scrolled now.
      ref.current?.measureLayout(content, (_left, inContent, _width, height) =>
        ref.current?.measureInWindow((_x, top) =>
          view.getNativeScrollRef()?.measureInWindow((_viewX, viewTop, _viewWidth, viewHeight) => {
            const by = toShow(
              { top, bottom: top + height },
              { top: viewTop, bottom: viewTop + viewHeight },
            );

            if (by !== 0) view.scrollTo({ y: inContent - (top - viewTop) + by, animated: !still });
          }),
        ),
      );
    }, after);

    return () => clearTimeout(timer);
  }, [arrives, after, scroll, still]);

  return ref;
}

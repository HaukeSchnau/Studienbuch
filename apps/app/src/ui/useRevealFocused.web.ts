/// <reference lib="dom" />
import { useRef, type ComponentRef } from "react";
import type { ScrollView, View } from "react-native";

import { revealed } from "./revealing.ts";

/**
 * useRevealFocused.ts on the web. The browser shows a field that takes the focus by itself, but not what
 * follows it, nor a field whose scroll view shrinks afterwards.
 */
export function useRevealFocused(steady: boolean, follows: boolean) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const heading = useRef(0);
  // The content's height without its heading.
  const rest = useRef(0);

  const show = (grew: boolean) => {
    const all: unknown = content.current;
    const field = document.activeElement;

    if (!(all instanceof HTMLElement)) return;

    // The scroll view's own content view stands between the two.
    const view = all.parentElement?.parentElement;

    if (
      field instanceof HTMLTextAreaElement &&
      all.contains(field) &&
      view instanceof HTMLElement
    ) {
      const { top, height } = field.getBoundingClientRect();

      scroll.current?.scrollTo({
        y: revealed({
          field: { top: top - all.getBoundingClientRect().top, height },
          content: view.scrollHeight,
          room: view.clientHeight,
        }),
        animated: false,
      });
    } else if (grew && !steady) {
      scroll.current?.scrollToEnd({ animated: true });
    }
  };

  return {
    scroll: {
      ref: scroll,
      onLayout: () => show(false),
      onContentSizeChange: (_width: number, height: number) => {
        const without = height - (follows ? heading.current : 0);
        const grew = rest.current > 0 && without > rest.current;

        rest.current = without;
        show(grew);
      },
    },
    content: { ref: content, onFocus: () => show(false) },
    onHeading: (height: number) => {
      heading.current = height;
    },
  };
}

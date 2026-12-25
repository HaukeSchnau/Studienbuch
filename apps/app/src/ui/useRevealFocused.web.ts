/// <reference lib="dom" />
import { useRef, type ComponentRef } from "react";
import type { ScrollView, View } from "react-native";

import { revealed } from "./revealing.ts";

/**
 * useRevealFocused.ts on the web. The browser shows a field that takes the focus by itself, but not what
 * follows it, nor a field whose scroll view shrinks afterwards.
 */
export function useRevealFocused(steady: boolean) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const whole = useRef(0);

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
        const grew = whole.current > 0 && height > whole.current;

        whole.current = height;
        show(grew);
      },
    },
    content: { ref: content, onFocus: () => show(false) },
  };
}

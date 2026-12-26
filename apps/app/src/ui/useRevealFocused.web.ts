/// <reference lib="dom" />
import { useRef, type ComponentRef } from "react";
import type { LayoutChangeEvent, ScrollView, View } from "react-native";

import { grew, revealed } from "./revealing.ts";

/**
 * useRevealFocused.ts on the web. The browser shows a field that takes the focus by itself, but not what
 * follows it, nor a field whose scroll view shrinks afterwards.
 */
export function useRevealFocused(steady: boolean) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const before = useRef<number>(undefined);

  const show = (opens: boolean) => {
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
    } else if (opens && !steady) {
      scroll.current?.scrollToEnd({ animated: true });
    }
  };

  return {
    scroll: {
      ref: scroll,
      onLayout: () => show(false),
      onContentSizeChange: () => show(false),
    },
    content: { ref: content, onFocus: () => show(false) },
    opens: {
      onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        const opens = grew(before.current, layout.height);

        before.current = layout.height;
        show(opens);
      },
    },
  };
}

import { useRef, type ComponentRef } from "react";
import { TextInput, type LayoutChangeEvent, type ScrollView, type View } from "react-native";

import { revealed } from "./revealing.ts";

/**
 * Keeps the field the keyboard types into in view, with what follows it, while its scroll view shrinks
 * above the keyboard or the text grows (`revealed`). What opens at the end while nothing is typed, such
 * as a calendar, comes into view too. Pass `scroll` to the scroll view and `content` to the view that
 * holds all of it.
 */
export function useRevealFocused() {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const room = useRef(0);
  const whole = useRef(0);
  // Where this scrolled to last, until the finger scrolls elsewhere.
  const at = useRef<number>(undefined);

  const go = (y: number) => {
    at.current = y;
    scroll.current?.scrollTo({ y, animated: true });
  };

  const end = () => Math.max(0, whole.current - room.current);

  const reveal = () => {
    const field = TextInput.State.currentlyFocusedInput();

    if (field === null || field === undefined || content.current === null) return;

    // A field of another screen isn't inside `content`, and nothing happens.
    field.measureLayout(
      content.current,
      (_left, top, _width, height) =>
        go(revealed({ field: { top, height }, content: whole.current, room: room.current })),
      () => undefined,
    );
  };

  // iOS leaves the content scrolled past its end when a closing keyboard gives it more room.
  const settle = () => {
    if (at.current !== undefined && at.current > end()) go(end());
  };

  return {
    scroll: {
      ref: scroll,
      onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
        room.current = nativeEvent.layout.height;

        if (isTyping()) reveal();
        else settle();
      },
      onContentSizeChange: (_width: number, height: number) => {
        const grew = whole.current > 0 && height > whole.current;

        whole.current = height;

        if (isTyping()) reveal();
        else if (grew) go(end());
        else settle();
      },
      onScrollBeginDrag: () => {
        at.current = undefined;
      },
    },
    content: { ref: content, onFocus: reveal },
  };
}

const isTyping = () => {
  const field = TextInput.State.currentlyFocusedInput();

  return field !== null && field !== undefined;
};

import { useEffect, useEffectEvent, useRef, type ComponentRef } from "react";
import {
  Keyboard,
  TextInput,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type View,
} from "react-native";

import { grew, revealed } from "./revealing.ts";

/**
 * Keeps the field the keyboard types into in view, with what follows it (`revealed`), and what opens at
 * the end while nothing is typed, unless the content is `steady`. `scroll` goes to the scroll view,
 * `content` to the view with all of it, and `opens` to the one in there where something can open: not
 * around a heading, which may move in or grow.
 */
export function useRevealFocused(steady: boolean) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const room = useRef(0);
  const whole = useRef(0);
  const before = useRef<number>(undefined);
  // Where it stands, or is on its way to.
  const at = useRef(0);
  // Something opened at the end under the keyboard, to be shown once that has gone.
  const opened = useRef(false);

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
    if (at.current > end()) go(end());
  };

  const rest = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    at.current = nativeEvent.contentOffset.y;
  };

  const showOpened = useEffectEvent(() => {
    if (opened.current && !isTyping()) go(end());

    opened.current = false;
  });

  useEffect(() => {
    const hidden = Keyboard.addListener("keyboardDidHide", showOpened);

    return () => hidden.remove();
  }, []);

  return {
    scroll: {
      ref: scroll,
      onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
        room.current = nativeEvent.layout.height;

        if (isTyping()) reveal();
        else settle();
      },
      onContentSizeChange: (_width: number, height: number) => {
        whole.current = height;

        if (isTyping()) reveal();
        else settle();
      },
      onScrollEndDrag: rest,
      onMomentumScrollEnd: rest,
    },
    content: { ref: content, onFocus: reveal },
    opens: {
      // React Native tells it after the content's new size, so the end is the new one.
      onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        const opens = grew(before.current, layout.height);

        before.current = layout.height;

        if (!opens || steady || isTyping()) return;

        // The end is another one once the keyboard has gone. iOS wouldn't take back a scroll to this
        // one before it moved.
        if (Keyboard.isVisible()) opened.current = true;
        else go(end());
      },
    },
  };
}

const isTyping = () => {
  const field = TextInput.State.currentlyFocusedInput();

  return field !== null && field !== undefined;
};

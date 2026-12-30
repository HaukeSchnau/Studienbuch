import { Frame } from "@stu/ui/Frame";
import { useNavigation } from "expo-router";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

import { isIPad } from "./is-ipad.ts";

/** How long iOS goes on moving a page that shows again, until the one above it has gone. */
const settling = 700;

/**
 * Keeps a page that stands at its top there while an iPad's window changes. iOS moves the scroll view
 * of a page that another one covers to 0, and as it shows again only by how much its inset has changed,
 * so its title would lie under the bars. `go` scrolls there at once, with `scrollToOverflowEnabled`.
 */
export function useKeptTop({
  top,
  on = true,
  go,
}: {
  /** The inset iOS starts the page below. */
  readonly top: number;
  readonly on?: boolean;
  readonly go: (y: number) => void;
}) {
  const navigation = useNavigation();
  const window = `${String(top)} ${String(Frame.useFrame().width)}`;
  /** The window the page was last put right for, `undefined` once it changed behind another page. */
  const settled = useRef<string | undefined>(window);
  const at = useRef(-top);
  /** Whether it stood at its top as another page covered it. */
  const stood = useRef(false);
  const until = useRef(0);

  const settle = () => {
    const kept = stood.current || at.current <= 0;

    if (on && isIPad && kept && Math.abs(at.current + top) > 1) go(-top);
  };

  const onWindow = useEffectEvent(() => {
    if (settled.current === window) return;

    if (!navigation.isFocused()) {
      settled.current = undefined;

      return;
    }

    settled.current = window;
    until.current = performance.now() + settling;
    settle();
  });

  const onCovered = useEffectEvent(() => {
    stood.current = Math.abs(at.current + top) <= 1;
  });

  useLayoutEffect(() => onWindow());
  useEffect(() => navigation.addListener("focus", () => onWindow()), [navigation]);
  useEffect(() => navigation.addListener("blur", () => onCovered()), [navigation]);

  return {
    /** A finger decides from here on. */
    onScrollBeginDrag: () => {
      until.current = 0;
    },
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      at.current = nativeEvent.contentOffset.y;

      if (performance.now() < until.current) settle();
      // Behind a changed window iOS may still move it once it counts as focused, just before the event.
      else if (settled.current !== undefined && navigation.isFocused()) {
        stood.current = false;
      }
    },
    /** The page itself goes to `y`: to a place it kept, or to a top, also behind another page. */
    onJump: (y: number) => {
      stood.current = y <= 0;

      if (stood.current) return;

      at.current = y;
      until.current = 0;
    },
  };
}

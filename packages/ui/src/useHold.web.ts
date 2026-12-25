/// <reference lib="dom" />
import { useEffect, useRef } from "react";
import type { MouseEvent, PressableProps } from "react-native";

import { useHolding, type HoldOptions } from "./useHolding.ts";
import { useStableCallback } from "./useStableCallback.ts";

declare module "react-native" {
  interface PressableProps {
    /** react-native-web hands it to the element. Native has none. */
    readonly onContextMenu?: ((event: MouseEvent) => void) | undefined;
  }
}

/**
 * useHold.ts on the web, from the pointer's own events: react-native-web's press also starts with a
 * key, goes on beside the button, and ends in a click, which no browser sends after a long touch.
 */
export function useHold(options: HoldOptions) {
  const { part, holding, take, stop, lift, press } = useHolding(options);
  const leave = useStableCallback(stop);
  // The finger lifted on the button, and its press is still due.
  const lifted = useRef(false);

  useEffect(() => {
    globalThis.addEventListener("blur", leave);
    // Another finger, wherever it lands. A new one on the button takes hold right after.
    globalThis.addEventListener("pointerdown", leave, { capture: true });
    document.addEventListener("visibilitychange", leave);

    return () => {
      globalThis.removeEventListener("blur", leave);
      globalThis.removeEventListener("pointerdown", leave, { capture: true });
      document.removeEventListener("visibilitychange", leave);
    };
  }, [leave]);

  const handlers: PressableProps = {
    onPointerDown: ({ nativeEvent: event, target }) => {
      // A mouse ends without a touch's end, which would count for the next touch.
      lifted.current = false;

      // A touch belongs to where it began, so the browser wouldn't say when it slides off.
      const element: unknown = target;

      if (element instanceof Element && element.hasPointerCapture(event.pointerId)) {
        element.releasePointerCapture(event.pointerId);
      }

      // Beside a palm that rests on the screen a finger only asks.
      if (event.isPrimary && event.button === 0) take();
    },
    onPointerMove: ({ nativeEvent }) => {
      // The mouse let go where the page didn't hear it.
      if (nativeEvent.buttons === 0) stop();
    },
    onPointerUp: () => {
      lifted.current = lift();
    },
    onPointerLeave: lift,
    onPointerCancel: lift,
    onTouchEnd: (event) => {
      // The click after a short touch would land on the question that opens under the finger.
      if (event.cancelable === true) event.preventDefault();

      if (lifted.current) press();

      lifted.current = false;
    },
    // A long touch opens the browser's menu, which takes the finger away.
    onContextMenu: (event) => event.preventDefault(),
    onPress: press,
  };

  return { part, holding, handlers };
}

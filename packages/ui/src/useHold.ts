import { useEffect } from "react";
import { AppState, type GestureResponderEvent, type PressableProps } from "react-native";

import { useHolding, type HoldOptions } from "./useHolding.ts";
import { useStableCallback } from "./useStableCallback.ts";

/**
 * Holding a button on the phones (useHold.web.ts on the web). Sliding off ends the hold, and so do a
 * second finger, a scroll, and an alert or another app in front. VoiceOver, TalkBack, a switch, the
 * voice and a keyboard only ever press.
 */
export function useHold(options: HoldOptions) {
  const { part, holding, take, stop, lift, press } = useHolding(options);
  const leave = useStableCallback(stop);

  useEffect(() => {
    const changes = AppState.addEventListener("change", (state) => {
      if (state !== "active") leave();
    });

    // Android stays "active" behind an alert or its own panels, and tells them by the window's focus.
    const blurs = AppState.addEventListener("blur", leave);

    return () => {
      changes.remove();
      blurs.remove();
    };
  }, [leave]);

  const handlers: PressableProps = {
    onPressIn: (event) => {
      if (isAlone(event)) take();
    },
    onTouchStart: (event) => {
      if (!isAlone(event)) stop();
    },
    onPressOut: lift,
    onPress: press,
  };

  return { part, holding, handlers };
}

const isAlone = ({ nativeEvent }: GestureResponderEvent) => nativeEvent.touches.length <= 1;

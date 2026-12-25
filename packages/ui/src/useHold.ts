import { useEffect } from "react";
import { AppState, Platform, type GestureResponderEvent, type PressableProps } from "react-native";

import { useHolding, type HoldOptions } from "./useHolding.ts";
import { useStableCallback } from "./useStableCallback.ts";

/**
 * Holding a button on the phones (useHold.web.ts on the web). Sliding off ends the hold, and so do a
 * second finger anywhere, a scroll, and the system or another app in front. A double tap of VoiceOver
 * or TalkBack, a switch, the voice and a keyboard only press. iOS leaves the finger with the button
 * when the app itself opens an alert or a sheet over it, and tells nobody, so a page that may do that
 * passes `onlyAsks` meanwhile.
 */
export function useHold(options: HoldOptions) {
  const { part, holding, take, stop, lift, press } = useHolding(options);
  const leave = useStableCallback(stop);

  useEffect(() => {
    const changes = AppState.addEventListener("change", (state) => {
      if (state !== "active") leave();
    });

    // Android stays "active" behind an alert or its own panels, and tells them by the window's focus.
    const blurs = Platform.OS === "android" ? AppState.addEventListener("blur", leave) : undefined;

    return () => {
      changes.remove();
      blurs?.remove();
    };
  }, [leave]);

  const handlers: PressableProps = {
    onPressIn: (event) => {
      if (isAlone(event)) take();
    },
    // While the button has the finger, it hears of every other one on the page too.
    onResponderStart: (event) => {
      if (!isAlone(event)) stop();
    },
    onPressOut: lift,
    onPress: press,
  };

  return { part, holding, handlers };
}

const isAlone = ({ nativeEvent }: GestureResponderEvent) => nativeEvent.touches.length <= 1;

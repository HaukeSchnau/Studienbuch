/// <reference lib="dom" />
import type { GestureResponderEvent, PressableProps } from "react-native";

// React Native for the web presses on the browser's `click`, which goes to the element holding both
// ends of a press. A button that moves while it is held, as a sign-in card's does while the card
// grows to its next step, loses that click to an ancestor, and the press is gone. Touch is left as
// it is: its click lands wherever the finger lifts and may press what moved there.

/** How far a mouse may move during a press and still press, as far as a long press may move. */
const slop = 10;

/** Buttons whose mouse let go in place and whose `click` hasn't come yet. */
const waiting = new WeakSet<Element>();

const buttonOf = (event: GestureResponderEvent) => {
  const target: unknown = event.currentTarget;

  return target instanceof Element ? target : undefined;
};

/** Whether the mouse let go where it went down, by the press's own record of where it started. */
const inPlace = (event: GestureResponderEvent) => {
  const { identifier, pageX, pageY } = event.nativeEvent;
  const record = event.touchHistory.touchBank[identifier];
  const released = "type" in event.nativeEvent && event.nativeEvent.type === "mouseup";

  return (
    released &&
    record !== undefined &&
    Math.hypot(pageX - record.startPageX, pageY - record.startPageY) <= slop
  );
};

/**
 * steady-press.ts on the web: a mouse that lets go where it went down presses the button it went
 * down on, even when the button has moved away by then. The browser sends `click` in the same task
 * as the release, so a click that came presses once and the fallback after it does nothing. A button
 * that is gone by then, as with a sheet that closed under the press, isn't pressed.
 */
export const steadyPress = (
  onPress: () => void,
  disabled: boolean,
): Pick<PressableProps, "onPress" | "onPressOut"> => ({
  onPress: (event) => {
    const button = buttonOf(event);

    if (button !== undefined) waiting.delete(button);
    onPress();
  },
  onPressOut: (event) => {
    const button = buttonOf(event);

    if (button === undefined || disabled || !inPlace(event)) return;

    waiting.add(button);
    setTimeout(() => {
      if (waiting.delete(button) && button.isConnected) onPress();
    }, 0);
  },
});

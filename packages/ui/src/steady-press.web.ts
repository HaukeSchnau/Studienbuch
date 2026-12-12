/// <reference lib="dom" />
import type { GestureResponderEvent, PressableProps } from "react-native";

// React Native for the web presses on the browser's `click`, which goes to the element holding both
// ends of a press. A button that moves while it is held, as a sign-in card's does while the card
// grows to its next step, loses that click to an ancestor, and the press is gone. Touch is left as
// it is: its click lands wherever the finger lifts and may press what moved there.

/** How far a mouse may move during a press and still press, as far as a long press may move. */
const slop = 10;

const starts = new WeakMap<Element, { readonly x: number; readonly y: number }>();

const buttonOf = (event: GestureResponderEvent) => {
  const target: unknown = event.currentTarget;

  return target instanceof Element ? target : undefined;
};

/**
 * steady-press.ts on the web: a mouse that lets go where it went down presses the button it went
 * down on, even when the button has moved away by then. Over the button, the click presses it.
 */
export const steadyPress = (
  onPress: () => void,
  disabled: boolean,
): Pick<PressableProps, "onPress" | "onPressIn" | "onPressOut"> => ({
  onPress,
  onPressIn: (event) => {
    const button = buttonOf(event);

    if (button !== undefined) {
      starts.set(button, { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
    }
  },
  onPressOut: (event) => {
    const button = buttonOf(event);
    const start = button === undefined ? undefined : starts.get(button);

    if (button === undefined || start === undefined) return;
    starts.delete(button);

    const { pageX, pageY } = event.nativeEvent;
    const released = "type" in event.nativeEvent && event.nativeEvent.type === "mouseup";
    const still = Math.hypot(pageX - start.x, pageY - start.y) <= slop;
    const under = document.elementFromPoint(pageX - window.scrollX, pageY - window.scrollY);

    if (released && still && !disabled && (under === null || !button.contains(under))) onPress();
  },
});

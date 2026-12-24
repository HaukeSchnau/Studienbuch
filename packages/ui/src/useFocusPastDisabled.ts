import { useRef, type ComponentRef, type RefObject } from "react";
import type { View } from "react-native";

/**
 * A ref for a button that turns `disabled` under its own press, such as one whose action runs. The
 * browser takes the keyboard focus from it, so on the web `neighbour` gets the focus as soon as it
 * can take it (a `tabIndex`), or, without one, the button takes it back when it is enabled again,
 * unless something else has it by then (useFocusPastDisabled.web.ts). VoiceOver and TalkBack stay on the button by themselves.
 */
export function useFocusPastDisabled(
  _disabled: boolean,
  _neighbour?: RefObject<ComponentRef<typeof View> | null>,
) {
  return useRef<ComponentRef<typeof View>>(null);
}

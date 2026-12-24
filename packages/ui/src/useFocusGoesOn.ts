import { useRef, type ComponentRef } from "react";
import type { View } from "react-native";

export interface FocusGoesOn {
  /** The row is on its way out of its list. */
  readonly leaves: boolean;
  /** Milliseconds it still stands there before it goes. */
  readonly after: number;
  /** What takes the focus after the list's last open row. Without it, the row keeps its focus. */
  readonly last: (() => ComponentRef<typeof View> | null) | undefined;
}

/**
 * A ref for a row that leaves its list, such as a ticked homework on the Übersicht. In the browser
 * the box of the next row that isn't ticked takes its keyboard focus (useFocusGoesOn.web.ts). VoiceOver
 * and TalkBack keep their row until the student moves on, so on the phones it only holds the ref.
 */
export function useFocusGoesOn(_row: FocusGoesOn) {
  return useRef<ComponentRef<typeof View>>(null);
}

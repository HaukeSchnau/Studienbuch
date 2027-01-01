import { useRef, type ComponentRef } from "react";
import type { View } from "react-native";

/**
 * A ref for what stands in the place of a control that is gone, as the row of a course's first grade does
 * once its sheet closes. When `returns` turns true it takes the keyboard focus after `after` milliseconds,
 * if nothing else has it. On the phones the screen reader goes on by itself, so here the ref does nothing.
 */
export function useFocusReturns(_returns: boolean, _after: number) {
  return useRef<ComponentRef<typeof View>>(null);
}

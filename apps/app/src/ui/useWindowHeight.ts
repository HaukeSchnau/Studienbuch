import { Platform, useWindowDimensions } from "react-native";

import { useKeyboardHeight } from "./useKeyboardHeight.ts";

/**
 * The window's height, whether a keyboard covers part of it or not. React Native for the web takes an
 * open keyboard off the window's height; the phones don't.
 */
export function useWindowHeight() {
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();

  return Platform.OS === "web" ? height + keyboard : height;
}

import { Tokens } from "@stu/ui/Tokens";
import { Platform, useWindowDimensions } from "react-native";

import { useKeyboardHeight } from "./useKeyboardHeight.ts";

/** The least window that shows a pinned foot, a phone's keyboard and a line between them. */
const least = 480;

/**
 * Whether a sheet has the room to pin more than its button. At large text, or in a window as low as a
 * browser zoomed to 400 %, a tall foot would leave none for the content.
 */
export function useRoomToPin() {
  const { height, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  // React Native for the web takes an open keyboard off the window's height; the phones don't.
  const window = Platform.OS === "web" ? height + keyboard : height;

  return window >= least && fontScale < Tokens.layout.largeTextAtFontScale;
}

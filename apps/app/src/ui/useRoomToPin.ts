import { Tokens } from "@stu/ui/Tokens";
import { Platform, useWindowDimensions } from "react-native";

import { useKeyboardHeight } from "./useKeyboardHeight.ts";

/**
 * The least window for a foot with a line or two over its button, which leaves room for a phone's
 * keyboard, and for one with several lines, which leaves room for the form's main part.
 */
const least = { Short: 480, Tall: 780 };

/**
 * Whether a sheet has the room to pin more than its button. At large text, or in a window as low as a
 * browser zoomed to 400 %, a tall foot would leave none for the content.
 */
export function useRoomToPin(foot: keyof typeof least = "Short") {
  const { height, fontScale } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  // React Native for the web takes an open keyboard off the window's height; the phones don't.
  const window = Platform.OS === "web" ? height + keyboard : height;

  return window >= least[foot] && fontScale < Tokens.layout.largeTextAtFontScale;
}

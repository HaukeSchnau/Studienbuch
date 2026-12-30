import { Tokens } from "@stu/ui/Tokens";
import { Platform, useWindowDimensions } from "react-native";

import { SheetRoom } from "./navigation/SheetRoom.ts";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";
import { useWindowHeight } from "./useWindowHeight.ts";

/**
 * The least window for a foot with a few lines over its button, which leaves room for a phone's
 * keyboard, for one with a sentence of up to nine lines, and for one with several such sentences,
 * which leaves room for the form's main part.
 */
const least = { Short: 480, Long: 600, Tall: 780 };

/** The same while the keyboard is open: what it leaves has to hold the heading and a field besides. */
const leastAbove = { Short: 380, Long: 500, Tall: 500 };

/**
 * Whether a sheet has the room to pin more than its button. At large text, or in a window as low as a
 * browser zoomed to 400 %, a tall foot would leave none for the content.
 */
export function useRoomToPin(foot: keyof typeof least = "Short") {
  const { fontScale } = useWindowDimensions();
  const height = useWindowHeight();
  const keyboard = useKeyboardHeight();
  const banner = SheetRoom.useTakenByBanner();
  // Only Android's sheets stand below it.
  const above = Platform.OS === "android" ? banner.height : 0;

  return (
    height >= least[foot] &&
    (keyboard === 0 || height - keyboard - above >= leastAbove[foot]) &&
    fontScale < Tokens.layout.largeTextAtFontScale
  );
}

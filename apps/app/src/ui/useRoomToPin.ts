import { Tokens } from "@stu/ui/Tokens";
import { useWindowDimensions } from "react-native";

import { useWindowHeight } from "./useWindowHeight.ts";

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
  const { fontScale } = useWindowDimensions();
  const height = useWindowHeight();

  return height >= least[foot] && fontScale < Tokens.layout.largeTextAtFontScale;
}

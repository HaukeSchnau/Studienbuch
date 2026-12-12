import type { PressableProps } from "react-native";

/**
 * A button's press handlers. The phones judge a release by where the press began, so a button the
 * layout moves while it is held still presses; steady-press.web.ts makes the web do the same.
 */
export const steadyPress = (
  onPress: () => void,
  _disabled: boolean,
): Pick<PressableProps, "onPress" | "onPressIn" | "onPressOut"> => ({ onPress });

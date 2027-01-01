import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useClearTop } from "./useClearTop.ts";

/**
 * The space above a screen's title. iOS insets the scroll view below the status bar itself, but not
 * below the dots of an iPad's window (`useClearTop`).
 */
export function useHeroTop(space: number) {
  const { top } = useSafeAreaInsets();
  const clear = useClearTop();

  return Platform.select({ android: clear + space, default: clear - top + space });
}

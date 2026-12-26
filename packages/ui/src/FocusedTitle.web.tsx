import { View } from "react-native";

import type { FocusedTitleProps } from "./FocusedTitle.tsx";
import { useFocusOnMount } from "./useFocusOnMount.ts";

/** FocusedTitle.tsx on the web, where a heading may not stand in another. */
export function FocusedTitle({ children }: FocusedTitleProps) {
  return (
    <View ref={useFocusOnMount()} tabIndex={-1}>
      {children}
    </View>
  );
}

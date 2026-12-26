import type { ReactNode } from "react";
import { View } from "react-native";

import { useFocusOnMount } from "./useFocusOnMount.ts";

export interface FocusedTitleProps {
  /** One heading. */
  readonly children: ReactNode;
}

/**
 * Around a title that takes the focus as it appears beside a page that stays in use, so a screen reader
 * and Tab go on from it. The phones focus this view and no longer its heading, so it is one itself.
 */
export function FocusedTitle({ children }: FocusedTitleProps) {
  return (
    <View ref={useFocusOnMount()} accessible accessibilityRole="header">
      {children}
    </View>
  );
}

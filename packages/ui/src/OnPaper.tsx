import type { ReactNode } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";

import { Theme } from "./Theme.ts";

export interface OnPaperProps {
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/**
 * A view whose content lies on paper: it stays light in the dark, like paper on a dark desk, because
 * `useTheme` gives it the light colours. `Paper` is one with a sheet's look.
 */
export function OnPaper({ style, children }: OnPaperProps) {
  return (
    <Theme.OnPaper value>
      <View style={style}>{children}</View>
    </Theme.OnPaper>
  );
}

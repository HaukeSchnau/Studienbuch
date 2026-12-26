import { View } from "react-native";

import type { OnPaperProps } from "./OnPaper.tsx";
import { Theme } from "./Theme.ts";

declare module "react-native" {
  // React Native for the web writes it as `data-` attributes.
  interface ViewProps {
    readonly dataSet?: Readonly<Record<string, string>> | undefined;
  }
}

/** OnPaper.tsx on the web, where CSS variables carry the light colours (`Theme.css`). */
export function OnPaper({ style, children }: OnPaperProps) {
  return (
    <View dataSet={Theme.paper} style={style}>
      {children}
    </View>
  );
}

import type { ReactNode } from "react";
import { View } from "react-native";

/** A control drawn inside a row that takes its presses and speaks for it, such as a row's switch. */
export function ForShow({ children }: { readonly children: ReactNode }) {
  return (
    <View pointerEvents="none" aria-hidden>
      {children}
    </View>
  );
}

import type { ReactNode } from "react";
import { View } from "react-native";

import { usePerch } from "./usePerch.ts";

export interface PerchProps {
  readonly id: string;
  /** How strongly its sticker shows here, such as less for a lesson that is over. It flies in full. */
  readonly quiet?: number;
  readonly children: ReactNode;
}

/** A sticker's place, from which it can fly into a sheet (`Flier`). While it is away, it is empty. */
export function Perch({ id, quiet = 1, children }: PerchProps) {
  const { ref, away } = usePerch(id, quiet);

  return (
    // Android would leave out a view without a look of its own, and nothing could be measured.
    <View ref={ref} collapsable={false} style={{ opacity: away ? 0 : quiet }}>
      {children}
    </View>
  );
}

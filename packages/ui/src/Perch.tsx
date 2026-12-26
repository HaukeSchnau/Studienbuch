import type { ReactNode } from "react";
import { View } from "react-native";

import { type Held, usePerch } from "./usePerch.ts";

export interface PerchProps {
  readonly id: string;
  /** How strongly its sticker shows here, such as less for a lesson that is over. It flies in full. */
  readonly quiet?: number;
  /** What it stands in, which a sheet about it keeps in sight. */
  readonly around?: Held["around"];
  readonly children: ReactNode;
}

/** A sticker's place, from which it can fly into a sheet (`Flier`). While it is away, it is empty. */
export function Perch({ id, quiet = 1, around, children }: PerchProps) {
  const { ref, away } = usePerch(id, quiet, around);

  return (
    // Android would leave out a view without a look of its own, and nothing could be measured.
    <View ref={ref} collapsable={false} style={{ opacity: away ? 0 : quiet }}>
      {children}
    </View>
  );
}

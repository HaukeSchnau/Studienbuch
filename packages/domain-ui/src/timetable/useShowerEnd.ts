import { useStableCallback } from "@stu/ui/useStableCallback";
import { useEffect } from "react";

import { Shower } from "./Shower.ts";

export interface ShowerEndProps {
  readonly shower: Shower.Shower;
  /** The seconds the slowest flake takes across the sky. */
  readonly crossing: number;
  readonly onEnd: () => void;
}

/** Tells about when the shower's last flake has left the sky. A resting shower doesn't end. */
export function useShowerEnd({ shower, crossing, onEnd }: ShowerEndProps) {
  const end = useStableCallback(onEnd);

  useEffect(() => {
    if (shower.blocks.length === 0 || shower.rests !== undefined) return;

    const timer = setTimeout(end, Shower.left(shower, performance.now(), crossing));

    return () => clearTimeout(timer);
  }, [shower, crossing, end]);
}

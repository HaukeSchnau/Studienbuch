import { falls, StampMark } from "@stu/ui/StampMark";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, type RefObject, useEffect, useRef } from "react";
import type { View } from "react-native";

/** Where confetti starts: the stamp. */
export type Landed = RefObject<ComponentRef<typeof View> | null>;

export interface StampProps {
  readonly text: string;
  /** `StampMark`'s */
  readonly large?: boolean;
  /** What a screen reader says as it lands, such as "Klausur Mathematik geklärt". */
  readonly spoken: string;
  /** Once, as it hits the paper: for the haptic and the confetti. */
  readonly onLand: (from: Landed) => void;
}

/** The green stamp that lands on a slip once its signatures are in, or on a Klausur that is settled. */
export function Stamp({ text, large, spoken, onLand }: StampProps) {
  const ref = useLanding(onLand);

  useAnnounceStatus(spoken);

  return (
    <StampMark ref={ref} large={large}>
      {text}
    </StampMark>
  );
}

/** Calls `onLand` once, when the stamp that just appeared touches the paper. */
export function useLanding(onLand: StampProps["onLand"]): Landed {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const land = useStableCallback(() => onLand(ref));

  useEffect(() => {
    const timer = setTimeout(land, 0.6 * falls);

    return () => clearTimeout(timer);
  }, [land]);

  return ref;
}

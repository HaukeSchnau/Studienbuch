import { Arrive } from "@stu/ui/Arrive";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, type RefObject, useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

/** Where confetti starts: the stamp. */
export type Landed = RefObject<ComponentRef<typeof View> | null>;

export interface StampProps {
  readonly text: string;
  /** What a screen reader says as it lands, such as "Klausur Mathematik geklärt". */
  readonly spoken: string;
  /** Once, as it hits the paper: for the haptic and the confetti. */
  readonly onLand: (from: Landed) => void;
}

/** The green stamp that lands on a slip once its signatures are in, or on a Klausur that is settled. */
export function Stamp({ text, spoken, onLand }: StampProps) {
  const { color } = Theme.useTheme();
  const ref = useLanding(onLand);

  useAnnounceStatus(spoken);

  return (
    <Arrive from="stamp" duration={fall}>
      <View ref={ref} style={[styles.stamp, { borderColor: color.paperAccent }]}>
        <Text variant="headline" weight="black" style={{ color: color.paperAccent }}>
          {text}
        </Text>
      </View>
    </Arrive>
  );
}

/** Milliseconds the stamp falls. It touches the paper after 60 % of them. */
const fall = 260;

/** Calls `onLand` once, when the stamp that just appeared touches the paper. */
export function useLanding(onLand: StampProps["onLand"]): Landed {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const land = useStableCallback(() => onLand(ref));

  useEffect(() => {
    const timer = setTimeout(land, 0.6 * fall);

    return () => clearTimeout(timer);
  }, [land]);

  return ref;
}

const styles = StyleSheet.create({
  stamp: {
    paddingHorizontal: Tokens.space.md,
    paddingVertical: Tokens.space.xs,
    borderWidth: 3,
    borderRadius: Tokens.radius.cell,
    backgroundColor: "rgba(255, 255, 255, 0.86)",
    transform: [{ rotate: "-9deg" }],
  },
});

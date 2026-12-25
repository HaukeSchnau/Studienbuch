import type { ReactNode } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { sides } from "./sides.ts";
import { useTurn } from "./useTurn.ts";

export interface TurnProps {
  readonly front: ReactNode;
  readonly back: ReactNode;
  /** Whether the back faces up. */
  readonly turned: boolean;
  /** A finger turned it to this side. */
  readonly onTurn: (turned: boolean) => void;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * A card with two sides that turns with the finger and keeps its speed. It is as tall as the taller
 * side. The side that faces away is hidden from a screen reader and the keyboard too, so whoever shows
 * it also needs a button that turns it. With reduced motion it changes sides at once.
 */
export function Turn({ front, back, turned, onTurn, style }: TurnProps) {
  const { pan, frontUp, backUp } = useTurn(turned, onTurn);

  return (
    <GestureDetector gesture={pan}>
      <View style={[sides.card, style]}>
        <Animated.View {...hiddenWhen(turned)} style={[sides.side, frontUp]}>
          {front}
        </Animated.View>
        <Animated.View {...hiddenWhen(!turned)} style={[sides.side, sides.back, backUp]}>
          {back}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const hiddenWhen = (away: boolean) =>
  ({
    "aria-hidden": away,
    accessibilityElementsHidden: away,
    importantForAccessibility: away ? "no-hide-descendants" : "auto",
    pointerEvents: away ? "none" : "auto",
  }) as const;

import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { useSwing } from "./useSwing.ts";

export interface SwingProps {
  /** It went past the middle under the finger. */
  readonly onPass?: () => void;
  /** Where it hangs from: give it a `transformOrigin` at the ring. */
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/**
 * Something that hangs on a ring: it comes in swinging, comes to rest, and swings again when a finger
 * pulls it aside or throws it. With reduced motion it hangs still. A decoration for a screen reader.
 */
export function Swing({ onPass, style, children }: SwingProps) {
  const { pan, hanging } = useSwing(onPass);

  return (
    <GestureDetector gesture={pan}>
      <Animated.View aria-hidden style={[style, hanging]}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

import type { ReactNode } from "react";
import { View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated";

import { DialNumber, type DialProps, dialStyles } from "./DialNumber.tsx";
import { step } from "./dialing.ts";
import { Press } from "./Press.tsx";
import { Theme } from "./Theme.ts";
import { useDial } from "./useDial.ts";

/**
 * A row of numbers to turn with the finger, under a mark in the middle. It runs on with a flick and
 * rests on a value. A tap on a number turns it there. For a screen reader it is one adjustable
 * control. Dial.web.tsx adds the arrow keys and typing.
 */
export function Dial({ label, values, value, rest, spoken, onChange, onTick }: DialProps) {
  const { color } = Theme.useTheme();
  const index = Math.max(0, values.indexOf(value ?? rest));

  const reach = (to: number) => {
    const reached = values[to];

    if (reached !== undefined && reached !== value) onChange(reached);
  };

  const { pan, at, strip, responder } = useDial(index, values.length, {
    onReach: reach,
    onTick,
  });

  return (
    <GestureDetector gesture={pan}>
      <View
        {...responder}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: value === null ? "noch nicht gewählt" : spoken(value) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) =>
          reach(value === null ? index : index + (nativeEvent.actionName === "increment" ? 1 : -1))
        }
        style={dialStyles.dial}
      >
        <Animated.View style={[dialStyles.strip, strip]}>
          {values.map((each, place) => (
            <Step key={each} place={place} at={at} standsOut={value !== null}>
              <Press onPress={() => reach(place)} style={dialStyles.press}>
                <DialNumber chosen={each === value}>{each}</DialNumber>
              </Press>
            </Step>
          ))}
        </Animated.View>
        <View
          style={[
            dialStyles.mark,
            { backgroundColor: value === null ? color.inkSoft : color.accent },
          ]}
        />
      </View>
    </GestureDetector>
  );
}

/** A number, fainter the further it is from the mark. */
function Step({
  place,
  at,
  standsOut,
  children,
}: {
  readonly place: number;
  readonly at: SharedValue<number>;
  /** The one at the mark is larger, once the dial has a value. */
  readonly standsOut: boolean;
  readonly children: ReactNode;
}) {
  const look = useAnimatedStyle(() => {
    const away = Math.abs(place - at.get());

    return {
      opacity: Math.max(0, Math.min(1, 1.45 - away * 0.33)),
      transform: [{ scale: standsOut ? 1 + 0.35 * Math.max(0, 1 - away) : 1 }],
    };
  });

  return (
    <Animated.View style={[dialStyles.step, { left: place * step }, look]}>
      {children}
    </Animated.View>
  );
}

import { StyleSheet, View } from "react-native";

import { type DialProps, DialNumber, dialStyles } from "./DialNumber.tsx";
import { step } from "./dialing.ts";
import { moves } from "./moves.web.ts";
import { Press } from "./Press.tsx";
import { Theme } from "./Theme.ts";
import { useDial } from "./useDial.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

declare module "react-native" {
  // React Native for the web's CSS mask, which fades the dial's ends.
  interface ViewStyle {
    readonly maskImage?: string;
  }
}

/**
 * Dial.tsx on the web, as a slider: the arrow keys move it, and a number typed on it turns it there.
 * It uses CSS transitions, so the web loads no Reanimated.
 */
export function Dial({ label, values, value, rest, spoken, onChange }: DialProps) {
  const { color } = Theme.useTheme();
  const still = useReducedMotion();
  const index = Math.max(0, values.indexOf(value ?? rest));

  const reach = (to: number) => {
    const reached = values[to];

    if (reached !== undefined && reached !== value) onChange(reached);
  };

  const { ref, handlers, strip } = useDial(index, value !== null, values, reach);

  return (
    <View
      ref={ref}
      {...handlers}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={values[0]}
      aria-valuemax={values.at(-1)}
      aria-valuenow={value ?? undefined}
      aria-valuetext={value === null ? "noch nicht gewählt" : spoken(value)}
      style={[dialStyles.dial, styles.dial]}
    >
      <View aria-hidden style={styles.faded}>
        <View style={[dialStyles.strip, strip]}>
          {values.map((each, place) => (
            <View
              key={each}
              style={[
                dialStyles.step,
                { left: place * step, transform: [{ scale: each === value ? 1.35 : 1 }] },
                still ? null : moves("release"),
              ]}
            >
              <Press focusable={false} onPress={() => reach(place)} style={dialStyles.press}>
                <DialNumber chosen={each === value}>{each}</DialNumber>
              </Press>
            </View>
          ))}
        </View>
      </View>
      <View
        style={[
          dialStyles.mark,
          { backgroundColor: value === null ? color.inkSoft : color.accent },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The browser keeps the scroll up and down, and the dial takes the finger sideways.
  dial: { cursor: "pointer", touchAction: "pan-y", userSelect: "none" },
  faded: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
    maskImage: "linear-gradient(90deg, transparent, #000 22%, #000 78%, transparent)",
  },
});

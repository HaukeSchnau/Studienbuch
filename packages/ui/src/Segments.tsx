import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { Checkable } from "./Checkable.tsx";
import { Glide } from "./Glide.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useSlide } from "./useSlide.ts";

export interface SegmentsProps<A extends string | number> {
  /** The question for screen readers, such as "Halbjahr". */
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly value: A;
    /** What the part shows, such as "12.1". */
    readonly label: string;
    /** What a screen reader says after it, such as "1. Halbjahr 2025/26". */
    readonly detail?: string;
    /** A choice that holds nothing yet, such as a Halbjahr without courses: a dashed outline. */
    readonly outlined?: boolean;
  }>;
  readonly value: Option.Option<A>;
  /** By a tap, or by a finger that slides across the switch, once for each part it comes to. */
  readonly onChange: (value: A) => void;
  /** Its width where that is known before anything is drawn, as on the landing page. */
  readonly width?: number;
}

/**
 * A few short choices as one switch across the screen, whose thumb springs to the chosen one. For
 * longer words or more choices than fit a phone's width, use `PillChoice`.
 */
export function Segments<A extends string | number>({
  label,
  options,
  value,
  onChange,
  width,
}: SegmentsProps<A>) {
  const { color } = Theme.useTheme();
  const chosen = options.findIndex((option) => Option.contains(value, option.value));

  const choose = (index: number) => {
    const option = options[index];

    if (option !== undefined && index !== chosen) onChange(option.value);
  };

  const slide = useSlide(options.length, choose);
  const across = width ?? slide.width;
  const part = across === undefined ? undefined : (across - 2 * inset) / options.length;

  return (
    <View
      ref={slide.ref}
      onLayout={slide.onLayout}
      {...slide.handlers}
      accessibilityRole="radiogroup"
      aria-label={label}
      style={[styles.track, { backgroundColor: color.track }]}
    >
      {part === undefined || chosen === -1 ? null : (
        <Glide
          spring="term"
          x={chosen * part}
          style={[styles.thumb, { width: part, backgroundColor: color.thumb }]}
        />
      )}
      {options.map((option, index) => (
        <Checkable
          key={String(option.value)}
          kind="radio"
          checked={index === chosen}
          label={option.detail === undefined ? option.label : `${option.label}, ${option.detail}`}
          onPress={() => choose(index)}
          style={() => styles.part}
        >
          <View
            style={[
              styles.word,
              option.outlined === true && index !== chosen
                ? [styles.outlined, { borderColor: color.inkSoft }]
                : null,
            ]}
          >
            <Text
              variant="headline"
              weight="heavy"
              numberOfLines={1}
              style={{ color: index === chosen ? color.ink : color.inkSoft }}
            >
              {option.label}
            </Text>
          </View>
        </Checkable>
      ))}
    </View>
  );
}

const inset = Tokens.space.xxs;

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    padding: inset,
    borderRadius: Tokens.radius.pill,
    // The browser keeps the scroll up and down, and the switch takes the finger sideways.
    touchAction: "pan-y",
    userSelect: "none",
  },
  thumb: {
    position: "absolute",
    top: inset,
    bottom: inset,
    left: inset,
    borderRadius: Tokens.radius.pill,
    boxShadow: "0 2px 6px rgba(32, 55, 85, 0.18)",
  },
  // Below Checkable's own minimum, as six parts share the narrowest phone.
  part: { flex: 1, minWidth: 0, alignItems: "center", justifyContent: "center" },
  // No wider, or "Nein" loses its end as one of six on a phone of 360 points.
  word: { paddingHorizontal: Tokens.space.xs, paddingVertical: Tokens.space.xxs },
  outlined: { borderWidth: 1.5, borderStyle: "dashed", borderRadius: Tokens.radius.pill },
});

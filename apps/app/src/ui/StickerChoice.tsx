import { Frame } from "@stu/ui/Frame";
import { Checkable } from "@stu/ui/Checkable";
import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

export interface StickerChoiceProps<A extends string> {
  /** The question it answers, for a screen reader. */
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly value: A;
    readonly label: string;
    /** The sticker, as `Sticker.svg` draws it. */
    readonly art: string;
  }>;
  readonly value: A;
  readonly onChange: (value: A) => void;
  /** While a run holds the choice as it is. */
  readonly disabled?: boolean;
}

/** One of a few things to pick from on the green, each a sticker with its name; the one picked lies on white. */
export function StickerChoice<A extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: StickerChoiceProps<A>) {
  const narrow = Frame.useFrame().width < 360;

  return (
    <View
      accessibilityRole="radiogroup"
      aria-label={label}
      style={[styles.row, options.length < 3 ? styles.few : null]}
    >
      {options.map((option) => {
        const chosen = option.value === value;

        return (
          <Checkable
            key={option.value}
            kind="radio"
            checked={chosen}
            disabled={disabled && !chosen}
            onPress={() => onChange(option.value)}
            style={() => [
              styles.thing,
              narrow ? styles.close : null,
              chosen ? styles.chosen : null,
            ]}
          >
            <View style={chosen ? styles.large : styles.small}>
              <Drawing xml={option.art} size={narrow ? 54 : 66} />
            </View>
            <Text
              variant="sky"
              style={[styles.name, { color: chosen ? Tokens.color.light.ink : "#FFFFFF" }]}
            >
              {option.label}
            </Text>
          </Checkable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: Tokens.space.sm,
  },
  few: { justifyContent: "center", columnGap: Tokens.space.xl },
  thing: {
    alignItems: "center",
    paddingHorizontal: Tokens.space.xs + Tokens.space.xxs,
    paddingTop: Tokens.space.xs,
    paddingBottom: Tokens.space.sm,
    borderRadius: 22,
  },
  // Three beside each other on a screen of 320 points.
  close: { paddingHorizontal: Tokens.space.xxs },
  chosen: { backgroundColor: "#FFFFFF" },
  name: { textAlign: "center" },
  small: { transform: [{ scale: 0.82 }] },
  large: { transform: [{ scale: 1.05 }, { rotate: "-4deg" }] },
});

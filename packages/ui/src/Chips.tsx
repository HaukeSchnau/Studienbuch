import type { ComponentRef, RefObject } from "react";
import { StyleSheet, View } from "react-native";

import { Frame } from "./Frame.ts";
import { Checkable } from "./Checkable.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useLargeFont } from "./useLargeText.ts";

export interface ChipsProps {
  /** The question, for screen readers. */
  readonly label: string;
  readonly choices: ReadonlyArray<{
    readonly label: string;
    readonly chosen: boolean;
    readonly onPress: () => void;
  }>;
  /** Holds the chip of that word, where something has to give it the focus back. */
  readonly refOf?: (word: string) => RefObject<ComponentRef<typeof View> | null> | undefined;
}

/** A sheet's few answers to one question as chips in a row, the chosen one blue. */
export function Chips({ label, choices, refOf }: ChipsProps) {
  return (
    <View accessibilityRole="radiogroup" aria-label={label} style={chipRow}>
      {choices.map(({ label: word, chosen, onPress }) => (
        <Checkable key={word} ref={refOf?.(word)} kind="radio" checked={chosen} onPress={onPress}>
          <Chip chosen={chosen}>{word}</Chip>
        </Checkable>
      ))}
    </View>
  );
}

/** What a chip looks like, for a button that stands in the row, such as "Datum". */
export function Chip({
  chosen,
  children,
}: {
  readonly chosen: boolean;
  readonly children: string;
}) {
  const { color } = Theme.useTheme();
  const narrow = Frame.useFrame().width < Tokens.layout.phoneWidth;
  const large = useLargeFont();

  return (
    <View
      style={[
        styles.pill,
        narrow ? styles.narrow : null,
        large ? styles.wrapping : null,
        { backgroundColor: chosen ? color.chosen : color.sheetField },
      ]}
    >
      <Text
        variant="subhead"
        weight="heavy"
        style={[styles.label, narrow ? styles.smaller : null, chosen ? styles.white : null]}
      >
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs + Tokens.space.xxs },
  pill: {
    flexGrow: 1,
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    borderRadius: Tokens.radius.pill,
  },
  // So all three stand in one row on a phone of 360 points.
  narrow: { paddingHorizontal: Tokens.space.sm },
  // Two lines of large text would start in a pill's round corners.
  wrapping: {
    paddingHorizontal: Tokens.space.lg,
    paddingVertical: Tokens.space.xs,
    borderRadius: Tokens.radius.tile,
  },
  label: { fontSize: 14.5 },
  smaller: { fontSize: 13.5 },
  white: { color: "#FFFFFF" },
});

/** The row chips stand in. */
export const chipRow = styles.row;

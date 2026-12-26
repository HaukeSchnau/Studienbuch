import { StyleSheet } from "react-native";

import { step } from "./dialing.ts";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface DialProps {
  /** What it sets, such as "Punkte". */
  readonly label: string;
  /** From left to right. */
  readonly values: ReadonlyArray<number>;
  /** The chosen one, or `null` while none is: the dial then stands at `rest`. */
  readonly value: number | null;
  readonly rest: number;
  /** A value as a screen reader says it, such as "10 Punkte, Note 2−". */
  readonly spoken: (value: number) => string;
  /** Hears each value under the finger, and as it lets go the one the dial runs out to. */
  readonly onChange: (value: number) => void;
  /** On the phones, for every number that passes the mark, also as the dial runs out. */
  readonly onTick: () => void;
}

/** One of `Dial`'s numbers. */
export function DialNumber({
  chosen,
  children,
}: {
  readonly chosen: boolean;
  readonly children: number;
}) {
  const { color } = Theme.useTheme();

  return (
    <Text
      weight={chosen ? "black" : "bold"}
      maxFontSizeMultiplier={1.3}
      style={[dialStyles.number, { color: chosen ? color.ink : color.inkSoft }]}
    >
      {String(children)}
    </Text>
  );
}

/** What `Dial` looks like on the phones and the web alike. */
export const dialStyles = StyleSheet.create({
  dial: { height: 60, overflow: "hidden" },
  strip: { position: "absolute", left: "50%", top: 0, height: 60 },
  step: { position: "absolute", width: step, marginLeft: -step / 2, height: 48 },
  press: { height: 48, alignItems: "center", justifyContent: "center" },
  // The font's own line height: Android scales a set one past `maxFontSizeMultiplier`, and the box
  // then cuts the numbers at large text.
  number: {
    fontSize: 19,
    lineHeight: undefined,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  mark: {
    position: "absolute",
    bottom: 0,
    left: "50%",
    width: 4,
    height: 12,
    marginLeft: -Tokens.space.xxs,
    borderRadius: 2,
  },
});

import { use } from "react";
import { StyleSheet } from "react-native";

import { MostScale, Text, type TextProps, type Variant } from "./Text.tsx";
import { Tokens } from "./Tokens.ts";
import { useHeadingFit } from "./useHeadingFit.ts";

export interface HeadingProps extends Omit<TextProps, "children" | "onLayout" | "weight"> {
  readonly children: string;
  readonly variant: Variant;
  readonly weight?: "bold" | "heavy" | "black";
  /** The points a line has, where the heading is only as wide as its words, as beside a chevron. */
  readonly room?: number | undefined;
}

/**
 * A large title. At large text it grows only until its longest word fills the line, so no word breaks
 * in the middle, and stays larger than body text. It must be as wide as its line, or get its `room`.
 */
export function Heading({ children, variant, weight, room, style, ...props }: HeadingProps) {
  const token = Tokens.type[variant];
  const { fontSize = token.size, lineHeight = token.line } = StyleSheet.flatten(style) ?? {};

  const fit = useHeadingFit(
    children,
    {
      size: fontSize,
      line: lineHeight,
      weight: weightOf(token.weight, weight),
      maxScale: Math.min(use(MostScale), "maxScale" in token ? token.maxScale : Infinity),
    },
    room,
  );

  return (
    <Text
      variant={variant}
      {...(weight === undefined ? null : { weight })}
      style={[style, fit.style]}
      {...props}
      {...fit.props}
    >
      {fit.text}
    </Text>
  );
}

const weights = { bold: "700", heavy: "800", black: "900" } as const;

/** The weight it is measured in: its own, or its token's, where bold stands for all lighter ones. */
const weightOf = (token: string, own: HeadingProps["weight"]) =>
  own === undefined ? (token === "900" || token === "800" ? token : "700") : weights[own];

import * as Record from "effect/Record";
import {
  Text as NativeText,
  Platform,
  StyleSheet,
  type TextProps as NativeTextProps,
} from "react-native";

import { Syllables } from "./Syllables.ts";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useSyllables } from "./useSyllables.ts";

declare module "react-native" {
  // The browser's own hyphenation, which React Native for the web passes on.
  interface TextStyle {
    readonly hyphens?: "manual";
  }
}

export type Variant = keyof typeof Tokens.type;

const weights = {
  regular: "400",
  medium: "500",
  semibold: "600",
  bold: "700",
  heavy: "800",
  black: "900",
} as const;

export type Weight = keyof typeof weights;

export interface TextProps extends NativeTextProps {
  readonly variant?: Variant;
  /** Replaces the token's weight, for a word that must stand out at its size or a quieter label. */
  readonly weight?: Weight;
}

/**
 * Text in Nunito at one of the type tokens. On iOS it follows Dynamic Type along the token's own text
 * style, as Android scales `sp` by itself. A long word breaks at a syllable, by the platform or by
 * useSyllables. An address never does, nor a code with `android_hyphenationFrequency="none"`.
 */
export function Text({
  variant = "body",
  weight,
  style,
  android_hyphenationFrequency: wanted,
  ...props
}: TextProps) {
  const { color } = Theme.useTheme();
  const syllables = useSyllables(props);
  const frequency = wanted ?? (Syllables.haveAddress(props.children) ? "none" : "normal");
  const breaks = frequency !== "none";
  const token: (typeof Tokens.type)[Variant] = Tokens.type[variant];

  return (
    <NativeText
      dynamicTypeRamp={token.ios}
      android_hyphenationFrequency={frequency}
      maxFontSizeMultiplier={"maxScale" in token ? token.maxScale : undefined}
      style={[
        styles[variant],
        { color: color.ink },
        weight === undefined ? null : { fontWeight: weights[weight] },
        breaks || Platform.OS !== "web" ? null : unbroken,
        style,
      ]}
      {...props}
      {...(breaks ? syllables : null)}
    />
  );
}

const unbroken = { hyphens: "manual" } as const;

const styles = StyleSheet.create(
  Record.map(Tokens.type, (token) => ({
    fontFamily: Theme.fontFamily,
    fontSize: token.size,
    lineHeight: token.line,
    fontWeight: token.weight,
  })),
);

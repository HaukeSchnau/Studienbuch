import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { createContext, use } from "react";
import {
  Text as NativeText,
  Platform,
  StyleSheet,
  type TextProps as NativeTextProps,
  useWindowDimensions,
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
 * From this text size on, "Do, 24. Dezember" may be wider than a phone's line, which would then break it
 * at any letter. So words joined by a no-break space part again.
 */
const loosens = 1.5;

/**
 * How far the text inside grows at most, for a part of the screen that has to leave room for the rest.
 * A token's own limit still counts where it is lower.
 */
export const MostScale = createContext(Number.POSITIVE_INFINITY);

/**
 * Text in Nunito at one of the type tokens. On iOS it follows Dynamic Type along the token's own text
 * style, as Android scales `sp` by itself. A long word breaks at a syllable, by the platform or by
 * useSyllables, but never an address, nor a code with `android_hyphenationFrequency="none"`.
 */
export function Text({
  variant = "body",
  weight,
  style,
  android_hyphenationFrequency = "normal",
  children,
  ...others
}: TextProps) {
  const { color } = Theme.useTheme();
  const { fontScale } = useWindowDimensions();

  const props = {
    ...others,
    children:
      Predicate.isString(children) && fontScale >= loosens
        ? children.replaceAll("\u00A0", " ")
        : children,
  };

  const syllables = useSyllables(props);
  const breaks = android_hyphenationFrequency !== "none";
  // Firefox hyphenates an address too, where the phones leave it alone. Soft hyphens still count.
  const own = Platform.OS === "web" && (!breaks || Syllables.haveAddress(props.children));
  const token: (typeof Tokens.type)[Variant] = Tokens.type[variant];
  const most = Math.min(use(MostScale), "maxScale" in token ? token.maxScale : Infinity);

  return (
    <NativeText
      dynamicTypeRamp={token.ios}
      android_hyphenationFrequency={android_hyphenationFrequency}
      maxFontSizeMultiplier={Number.isFinite(most) ? most : undefined}
      style={[
        styles[variant],
        { color: color.ink },
        weight === undefined ? null : { fontWeight: weights[weight] },
        own ? unbroken : null,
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

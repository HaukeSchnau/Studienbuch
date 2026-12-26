import { Platform, useWindowDimensions, type TextProps } from "react-native";

import { Frame } from "./Frame.ts";
import { HeadingFit } from "./HeadingFit.ts";
import { Syllables } from "./Syllables.ts";
import type { TextWidth } from "./TextWidth.ts";
import { Tokens } from "./Tokens.ts";
import { useLayout } from "./useLayout.ts";

export interface HeadingType {
  readonly size: number;
  readonly line: number;
  readonly weight: TextWidth.Weight;
  /** How many times its size the text may grow at most (`Tokens.type`). */
  readonly maxScale?: number | undefined;
}

/**
 * A heading's words and the props that keep each word whole (HeadingFit.ts). Spread `props` on a text
 * as wide as its line, which it measures, or pass the line's `room` where the text is only as wide as
 * its words. `style` goes behind the text's own size.
 */
export function useHeadingFit(
  text: string,
  { size, line, weight, maxScale = Number.POSITIVE_INFINITY }: HeadingType,
  room?: number,
) {
  const { fontScale } = useWindowDimensions();
  const frame = Frame.useFrame();
  // A page prerendered without a window shows the usual size.
  const width = frame === Frame.unknown ? Number.POSITIVE_INFINITY : frame.width;
  const { layout, onLayout } = useLayout();

  const fitted = HeadingFit.fit(text, weight, {
    size,
    line,
    room: room ?? layout?.width ?? width - 2 * Tokens.layout.margin,
    fontScale: Math.min(fontScale, maxScale),
  });

  const words = Platform.OS === "android" ? breakable(fitted.text) : fitted.text;
  const plain = Syllables.whole(text);

  return {
    text: words,
    props: {
      ...(room === undefined ? { onLayout } : null),
      // Android otherwise also breaks words that fit a line of their own, as "Len-a".
      android_hyphenationFrequency: fitted.hyphenated ? "normal" : "none",
      ...(fitted.size === undefined
        ? null
        : { maxFontSizeMultiplier: Math.max(1, fitted.size.points / size) }),
      // A screen reader would spell a word with soft hyphens in parts.
      ...(words === plain ? null : { accessibilityLabel: plain }),
    } satisfies TextProps,
    // Always both, because React Native passes on that a height is gone or back only when the same style
    // named it before.
    style:
      fitted.size === undefined ? { fontSize: size, lineHeight: line } : capped(fitted.size, size),
  };
}

/** With hyphenation off, Android breaks behind a hyphen only where a zero-width space follows it. */
const breakable = (text: string) => text.replace(/-(?=\p{L})/gu, "-\u200B");

/**
 * `maxFontSizeMultiplier` caps the font everywhere, but the line's height on iOS only. Android keeps
 * the font's own line there, because it may scale large text less than `fontScale` says.
 */
const capped = ({ points, line }: NonNullable<HeadingFit.Fitted["size"]>, size: number) => {
  const growth = Math.max(1, points / size);

  return {
    fontSize: points / growth,
    lineHeight: Platform.OS === "android" ? undefined : line / growth,
  };
};

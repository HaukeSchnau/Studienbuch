import * as Predicate from "effect/Predicate";
import { Platform, type TextProps } from "react-native";

import { Syllables } from "./Syllables.ts";
import { useLargeFont } from "./useLargeText.ts";

const isWords = Predicate.or(Predicate.isString, Predicate.isNumber);

/**
 * The props that let long words break at their syllables at large text on iOS, where React Native
 * offers no hyphenation and a word wider than its line breaks at any letter. Text to select stays as
 * written, because a copy would carry the soft hyphens along.
 */
export function useSyllables({
  children,
  selectable,
  accessibilityLabel,
}: TextProps): Pick<TextProps, "children" | "accessibilityLabel"> {
  const large = useLargeFont();

  if (Platform.OS !== "ios" || !large || selectable === true) return {};

  const parts = [children].flat();

  // A screen reader would spell a word with soft hyphens in parts, and the text to give it instead
  // is known only where nothing but words is inside.
  if (!parts.every(isWords)) return {};

  const text = parts.join("");
  const broken = Syllables.ofText(text);

  return broken === text
    ? {}
    : { children: broken, accessibilityLabel: accessibilityLabel ?? Syllables.whole(text) };
}

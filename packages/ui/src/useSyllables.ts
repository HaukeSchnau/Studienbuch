import * as Predicate from "effect/Predicate";
import { use } from "react";
import { Platform, type TextProps, unstable_TextAncestorContext } from "react-native";

import { Syllables } from "./Syllables.ts";
import { useLargeFont } from "./useLargeText.ts";

const isWords = Predicate.or(Predicate.isString, Predicate.isNumber);

/**
 * Lets long words break at their syllables at large text on iOS, where React Native would break them at
 * any letter. Text to select stays as written, because a copy would carry the soft hyphens along, and
 * so does text inside another one, whose label VoiceOver never reads.
 */
export function useSyllables({
  children,
  selectable,
  accessibilityLabel,
}: TextProps): Pick<TextProps, "children" | "accessibilityLabel"> {
  const large = useLargeFont();
  const inside = use(unstable_TextAncestorContext);

  if (Platform.OS !== "ios" || !large || inside || selectable === true) return {};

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

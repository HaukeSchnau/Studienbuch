import { Platform, useWindowDimensions } from "react-native";

import { AddressFit } from "./AddressFit.ts";
import { Frame } from "./Frame.ts";
import type { TextWidth } from "./TextWidth.ts";
import { Tokens } from "./Tokens.ts";

declare module "react-native" {
  // What React Native for the web passes on to the browser.
  interface TextStyle {
    readonly whiteSpace?: "pre";
  }
}

export interface AddressType {
  readonly size: number;
  readonly weight: TextWidth.Weight;
  /** How many times its size the text may grow at most (`Tokens.type`). */
  readonly maxScale?: number | undefined;
  /** `AddressFit.Frame.after` */
  readonly after?: string | undefined;
  /** The phones let someone copy it. */
  readonly selectable?: boolean;
  /** How wide its column gets at most, the margins included. */
  readonly column?: number;
}

/**
 * An email address on a line of its own or in a sentence, whole or broken behind its "@" alone
 * (AddressFit.ts). Put `text` into a text of this type and spread `props` on it.
 */
export function useAddressFit(
  address: string,
  {
    size,
    weight,
    maxScale = Number.POSITIVE_INFINITY,
    after,
    selectable = false,
    column = Tokens.layout.contentMaxWidth,
  }: AddressType,
) {
  const { fontScale } = useWindowDimensions();
  const { width } = Frame.useFrame();

  const { text, scale, holds } = AddressFit.fit(address, weight, {
    size: size * Math.min(fontScale, maxScale),
    room: Math.min(width, column) - 2 * Tokens.layout.margin,
    after,
  });

  const web = Platform.OS === "web";

  return {
    // The phones would also break a sentence behind a hyphen, which a word joiner forbids. An address
    // that can be copied must not bring one along: the browser has a style instead, and one on a line
    // of its own fits it.
    text: holds && !web && !selectable ? text.replaceAll("-", "-\u2060") : text,
    props: {
      android_hyphenationFrequency: "none" as const,
      style: { fontSize: size * scale, ...(holds && web ? { whiteSpace: "pre" as const } : null) },
    },
  };
}

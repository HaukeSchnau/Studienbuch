import { useWindowDimensions } from "react-native";

import { AddressFit } from "./AddressFit.ts";
import type { EmailAddressProps } from "./EmailAddress.tsx";
import { Frame } from "./Frame.ts";
import { Tokens } from "./Tokens.ts";

/** An address's lines in its column, and their size (`AddressFit`). */
export function useAddressFit({
  address,
  variant,
  weight,
  after,
  column = Tokens.layout.contentMaxWidth,
}: EmailAddressProps) {
  const { fontScale } = useWindowDimensions();
  const { width } = Frame.useFrame();
  const token = Tokens.type[variant];
  const most = "maxScale" in token ? token.maxScale : Number.POSITIVE_INFINITY;

  const { lines, scale } = AddressFit.fit(address, weights[weight], {
    size: token.size,
    fontScale: Math.min(fontScale, most),
    room: Math.min(width, column) - 2 * Tokens.layout.margin,
    after,
  });

  return { lines, size: { fontSize: token.size * scale } };
}

const weights = { bold: "700", heavy: "800", black: "900" } as const;

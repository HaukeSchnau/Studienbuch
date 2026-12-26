import { type StyleProp, type TextStyle, View } from "react-native";

import { Text } from "./Text.tsx";
import type { Tokens } from "./Tokens.ts";
import { useAddressFit } from "./useAddressFit.ts";

export interface EmailAddressProps {
  readonly address: string;
  readonly variant: keyof typeof Tokens.type;
  readonly weight: "bold" | "heavy" | "black";
  /** It stands on lines of its own, where it can be copied, and not in a sentence. */
  readonly alone?: boolean;
  /** The sign that follows it in its sentence, such as "?". */
  readonly after?: string | undefined;
  /** How wide its column gets at most, the margins included. */
  readonly column?: number;
  readonly style?: StyleProp<TextStyle>;
}

/**
 * An email address that stands out, whole or broken behind its "@" alone (`AddressFit`). What can be
 * copied holds no sign for the break: the phones can break a text only at one, so there an address in
 * two lines is two texts, each copied by itself. A sentence can't be copied there.
 */
export function EmailAddress(props: EmailAddressProps) {
  const { variant, weight, alone = false, style } = props;
  const { lines, size } = useAddressFit(props);

  if (alone) {
    return (
      <View>
        {lines.map((line) => (
          <Text key={line} {...{ variant, weight }} {...whole} selectable style={[style, size]}>
            {line}
          </Text>
        ))}
      </View>
    );
  }

  return (
    <Text {...{ variant, weight }} {...whole} style={[style, size]}>
      {/* A word joiner keeps a name with a hyphen on one line. */}
      {lines.join("\n").replaceAll("-", "-\u2060")}
    </Text>
  );
}

const whole = { android_hyphenationFrequency: "none" } as const;

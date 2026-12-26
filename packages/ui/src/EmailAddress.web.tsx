import { Text } from "./Text.tsx";
import type { EmailAddressProps } from "./EmailAddress.tsx";
import { useAddressFit } from "./useAddressFit.ts";

/**
 * EmailAddress.tsx on the web, where every text can be copied: each part is a box of its own, and a line
 * breaks between boxes without a sign in the text.
 */
export function EmailAddress(props: EmailAddressProps) {
  const { variant, weight, style } = props;
  const { lines, size } = useAddressFit(props);

  return (
    <Text {...{ variant, weight }}>
      {lines.map((line) => (
        <Text key={line} {...{ variant, weight }} style={[style, size, box]}>
          {line}
        </Text>
      ))}
    </Text>
  );
}

// A part too long even alone breaks within its line.
const box = { display: "inline-block", maxWidth: "100%" } as const;

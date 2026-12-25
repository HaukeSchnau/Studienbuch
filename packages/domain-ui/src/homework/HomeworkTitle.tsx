import { Text, type TextProps } from "@stu/ui/Text";
import { useWindowDimensions } from "react-native";

/** How wide the word is in Nunito's black weight, in font sizes: 7.02, and a hair of room. */
const wide = 7.1;

/**
 * "Hausaufgaben" as a title. The word has no good place to break, so it grows with the text size only
 * until it fills `room`, the points it has in a line. It scales itself, because Android caps a font's
 * growth but not its line's.
 */
export function HomeworkTitle({
  size,
  room,
  style,
  ...props
}: Omit<TextProps, "children" | "weight"> & { readonly size: number; readonly room: number }) {
  const { fontScale } = useWindowDimensions();
  const fits = Math.min(size * fontScale, Math.max(size, room / wide));

  return (
    <Text
      weight="black"
      allowFontScaling={false}
      style={[{ color: "#FFFFFF", fontSize: fits, lineHeight: Math.round(fits * 1.25) }, style]}
      {...props}
    >
      Hausaufgaben
    </Text>
  );
}

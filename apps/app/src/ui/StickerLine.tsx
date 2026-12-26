import { Drawing } from "@stu/ui/Drawing";
import { StackingRow } from "@stu/ui/StackingRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

export interface StickerLineProps {
  /** The sticker's SVG, such as `GradeArt.drawings.Overall`. */
  readonly drawing: string;
  readonly text: string;
  /** What follows from it, in a quieter line below. */
  readonly more?: string;
}

/** Why a screen has nothing to show yet: a sentence on the canvas beside its sticker. */
export function StickerLine({ drawing, text, more }: StickerLineProps) {
  const { color } = Theme.useTheme();

  return (
    <StackingRow fitsNarrow lead={<Drawing xml={drawing} size={40} />}>
      <View accessibilityLiveRegion="polite" style={styles.text}>
        <Text variant="headline" weight="heavy">
          {text}
        </Text>
        {more === undefined ? null : (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {more}
          </Text>
        )}
      </View>
    </StackingRow>
  );
}

const styles = StyleSheet.create({ text: { gap: Tokens.space.xs } });

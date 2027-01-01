import { SignatureBox } from "@stu/core";
import { Theme } from "@stu/ui/Theme";
import { Vector } from "@stu/ui/Vector";
import { StyleSheet, View } from "react-native";

/**
 * Signature strokes in the text's ink, or in `ink` on paper, as wide as the parent. `strokes` is path data on
 * `SignatureBox.box`: a stored signature's, or the pad's while someone draws. The parent names it.
 */
export function SignatureView({
  strokes,
  ink,
}: {
  readonly strokes: string;
  readonly ink?: string;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.box}>
      <Vector
        width="100%"
        height="100%"
        viewBox={`0 0 ${String(SignatureBox.box.width)} ${String(SignatureBox.box.height)}`}
        paths={strokes === "" ? [] : [{ d: strokes, stroke: ink ?? color.ink, strokeWidth: 8 }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: "100%", aspectRatio: SignatureBox.box.width / SignatureBox.box.height },
});

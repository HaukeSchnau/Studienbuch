import { Frame } from "@stu/ui/Frame";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";

export interface FieldPageProps {
  /** The words over the field, such as what someone signs. */
  readonly children: ReactNode;
  /** A field that takes every touch, with what belongs right under it. */
  readonly field?: ReactNode;
  /** How many times as wide as high the field is. It grows with the page in this shape. */
  readonly ratio?: number;
}

/**
 * Words over a field that people draw on. On the web the page scrolls as a whole, so a small or
 * zoomed window reaches all of it. On the phones, which stay upright, only the words scroll:
 * Android's scroll view takes a fast stroke that starts in it before JavaScript can keep it.
 */
export function FieldPage({ children, field, ratio = 0 }: FieldPageProps) {
  const whole = Platform.OS === "web";
  const { height } = Frame.useFrame();

  // As large as leaves the words and the buttons in sight.
  const most = Math.max(
    Tokens.layout.contentMaxWidth,
    Math.min(Tokens.layout.weekMaxWidth, (height - around) * ratio),
  );

  const below =
    field === undefined ? null : <View style={[styles.field, { maxWidth: most }]}>{field}</View>;

  return (
    <>
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the page has no header or tab bar to scroll under. */}
      <ScrollView style={whole ? styles.whole : styles.part} contentContainerStyle={styles.column}>
        <View style={[styles.words, { maxWidth: most }]}>{children}</View>
        {whole ? below : null}
      </ScrollView>
      {whole ? null : below}
    </>
  );
}

/** The words above the field and what stands below it, in points. */
const around = 330;

const styles = StyleSheet.create({
  whole: { flex: 1, width: "100%" },
  part: { flexGrow: 0, flexShrink: 1, width: "100%" },
  column: { alignItems: "center" },
  words: {
    width: "100%",
    padding: Tokens.layout.gutter,
    gap: Tokens.space.lg,
  },
  field: {
    alignSelf: "center",
    width: "100%",
    paddingHorizontal: Tokens.layout.gutter,
    paddingBottom: Tokens.space.lg,
  },
});

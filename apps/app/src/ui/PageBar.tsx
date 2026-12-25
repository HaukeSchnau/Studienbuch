import { Icon, type IconName } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

export interface PageBarProps {
  /** The glyphs' colour: the accent on the canvas, white on homework's blue. */
  readonly color: string;
  readonly onBack: () => void;
  /** The page's one thing to do, at the right, such as "Note eintragen". */
  readonly action?:
    | { readonly label: string; readonly icon: IconName; readonly onPress: () => void }
    | undefined;
}

/**
 * The top of a page above a tab, on every platform: a plain chevron back, and at the right its one
 * thing to do. Its route hides the system's header; the phones' back gestures work as everywhere else.
 * It stands on the content's margin, which the glyphs' targets reach past.
 */
export function PageBar({ color, onBack, action }: PageBarProps) {
  return (
    <View style={styles.bar}>
      <Glyph label="Zurück" icon="back" color={color} onPress={onBack} />
      {action === undefined ? null : <Glyph {...action} color={color} />}
    </View>
  );
}

function Glyph({
  label,
  icon,
  color,
  onPress,
}: {
  readonly label: string;
  readonly icon: IconName;
  readonly color: string;
  readonly onPress: () => void;
}) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.glyph}
    >
      <Icon name={icon} color={color} size={28} />
    </Press>
  );
}

const styles = StyleSheet.create({
  // The glyphs' drawn edges stand on the margin.
  bar: {
    flexGrow: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    marginHorizontal: -Tokens.space.md,
  },
  glyph: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
});

import { StyleSheet } from "react-native";

import { Icon } from "./Icon.tsx";
import { Press } from "./Press.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

/**
 * The way to Profil: the student's initial, or a figure while the name is sealed. On the green it is a
 * white disc in both schemes, as the flag and the stickers' edges are.
 */
export function ProfileButton({
  initials,
  onCanvas = false,
  onPress,
}: {
  readonly initials: string | undefined;
  /** Beside the greeting at large text, where there is no green. */
  readonly onCanvas?: boolean;
  readonly onPress: () => void;
}) {
  const { color } = Theme.useTheme();
  const { accent } = onCanvas ? color : Tokens.color.light;

  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Profil"
      hitSlop={4}
      onPress={onPress}
      style={[styles.button, { backgroundColor: onCanvas ? color.track : "#FFFFFF" }]}
    >
      {initials === undefined ? (
        <Icon name="person" color={accent} size={22} />
      ) : (
        <Text
          variant="headline"
          weight="black"
          // Capping the scale at 1 would still scale the line on Android.
          allowFontScaling={false}
          style={{ color: accent }}
        >
          {initials}
        </Text>
      )}
    </Press>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
});

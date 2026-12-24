import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet } from "react-native";

import { Profile } from "../profile/Profile.ts";

/**
 * The way to Profil: the student's initial, or a figure while the name is sealed. On the green it is a
 * white disc in both schemes, as the flag and the stickers' edges are.
 */
export function ProfileButton({
  name,
  onCanvas = false,
  onPress,
}: {
  readonly name: Option.Option<string>;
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
      {Option.match(name, {
        onNone: () => <Icon name="person" color={accent} size={22} />,
        onSome: (found) => (
          <Text
            variant="headline"
            weight="black"
            // Capping the scale at 1 would still scale the line on Android.
            allowFontScaling={false}
            style={{ color: accent }}
          >
            {Profile.initials(found)}
          </Text>
        ),
      })}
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

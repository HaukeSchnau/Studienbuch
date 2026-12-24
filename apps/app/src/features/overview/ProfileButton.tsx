import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet } from "react-native";

import { Profile } from "../profile/Profile.ts";

// A white disc on the green in both schemes, as the flag and the stickers' edges are.
const color = Tokens.color.light;

/** The way to Profil on the hero: the student's initial, or a figure while the name is sealed. */
export function ProfileButton({
  name,
  onPress,
}: {
  readonly name: Option.Option<string>;
  readonly onPress: () => void;
}) {
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Profil"
      hitSlop={4}
      onPress={onPress}
      style={[styles.button, { backgroundColor: color.surface }]}
    >
      {Option.match(name, {
        onNone: () => <Icon name="person" color={color.accent} size={22} />,
        onSome: (found) => (
          <Text
            variant="headline"
            weight="black"
            // Capping the scale at 1 would still scale the line on Android.
            allowFontScaling={false}
            style={{ color: color.accent }}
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

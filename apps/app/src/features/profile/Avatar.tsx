import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { Profile } from "./Profile.ts";

const sizes = {
  small: { width: 42, height: 42, variant: "headline", icon: 22 },
  large: { width: 72, height: 72, variant: "title1", icon: 34 },
} as const;

/** The initials in a blue circle, as legacy's profile had them, or a person without a name. */
export function Avatar({
  name,
  size,
}: {
  readonly name: Option.Option<string>;
  readonly size: keyof typeof sizes;
}) {
  const { subject } = Theme.useTheme();
  const { width, height, variant, icon } = sizes[size];

  return (
    <View aria-hidden style={[styles.disc, { width, height, backgroundColor: subject.blue.fill }]}>
      {Option.match(name, {
        onNone: () => <Icon name="person" color="#FFFFFF" size={icon} />,
        onSome: (found) => (
          <Text variant={variant} weight="black" maxFontSizeMultiplier={1} style={styles.initials}>
            {Profile.initials(found)}
          </Text>
        ),
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { borderRadius: Tokens.radius.pill, alignItems: "center", justifyContent: "center" },
  initials: { color: "#FFFFFF" },
});

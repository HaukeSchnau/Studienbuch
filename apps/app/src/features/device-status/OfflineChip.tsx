import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

/**
 * The white chip under the hero's subtitle while the device is offline (m1-screens.md): "Offline",
 * or how many changes wait for the network. Online it is gone and takes no room: an empty line on
 * every screen cost more than the content moving once when the connection drops.
 */
export function OfflineChip({
  offline,
}: {
  readonly offline: Option.Option<{ readonly waiting: number }>;
}) {
  const { color, elevation } = Theme.useTheme();

  const text = Option.map(offline, ({ waiting }) =>
    waiting === 0
      ? "Offline"
      : waiting === 1
        ? "Offline, 1 Änderung wartet"
        : `Offline, ${String(waiting)} Änderungen warten`,
  );

  useAnnounceStatus(Option.getOrUndefined(text));

  return (
    // The line is the live region, so a screen reader hears the chip come.
    <View accessibilityLiveRegion="polite">
      {Option.match(text, {
        onNone: () => null,
        onSome: (text) => (
          <View
            style={[styles.chip, { backgroundColor: color.surface, boxShadow: elevation.float }]}
          >
            <Icon name="cloudOff" color={color.warning} size={20} />
            <Text variant="subhead" weight="bold">
              {text}
            </Text>
          </View>
        ),
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignSelf: "flex-start",
    alignItems: "center",
    gap: Tokens.space.xs,
    minHeight: 32,
    marginTop: Tokens.space.sm,
    borderRadius: Tokens.radius.pill,
    paddingLeft: Tokens.space.sm + Tokens.space.xxs,
    paddingRight: Tokens.space.md + Tokens.space.xxs,
    paddingVertical: Tokens.space.xs,
  },
});

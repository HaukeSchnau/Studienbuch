import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Arrive } from "@stu/ui/Arrive";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { keepFocusFor } from "@stu/ui/useKeptFocus";
import * as Option from "effect/Option";
import { useIsFocused } from "expo-router";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { floatingBottom } from "../../ui/HeroScreen.tsx";
import { HomeworkState } from "./HomeworkState.ts";

/**
 * "Rückgängig" above the tab bar while the last homework marked done can be opened again
 * (`HomeworkState.undoable`). Place it after the screen's scroll view. While it has the keyboard focus
 * it stays, and a press hands the focus to the box of the homework it brings back.
 */
export function HomeworkUndo({ accountId }: { readonly accountId: string }) {
  const { color, elevation } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const haptic = useHaptics();
  const undoable = useAtomValue(HomeworkState.undoable(accountId));
  const toggle = useAtomSet(HomeworkState.setDone(accountId));
  const hold = useAtomSet(HomeworkState.undoHeld(accountId));

  // A locked notebook takes no change, and another device may have deleted or opened it meanwhile.
  const homework = Option.getOrUndefined(
    Option.map(useAtomValue(HomeworkState.screen(accountId)), HomeworkState.known),
  );

  // The Übersicht stays mounted under homework's page, and both offer it.
  const focused = useIsFocused();

  const shown = Option.filter(
    undoable,
    ({ id }) => focused && homework?.find((each) => each.id === id)?.doneOn !== undefined,
  );

  // iOS knows no live region.
  useAnnounceStatus(Option.isSome(shown) ? "Rückgängig" : undefined);

  return (
    <View
      accessibilityLiveRegion="polite"
      pointerEvents="box-none"
      style={[styles.place, { bottom: floatingBottom(insets.bottom) }]}
    >
      {Option.isNone(shown) ? null : (
        <Arrive key={shown.value.id} duration={320}>
          <Press
            accessibilityRole="button"
            onFocus={() => hold(true)}
            onBlur={() => hold(false)}
            onPress={() => {
              keepFocusFor(shown.value.id);
              haptic("light");
              toggle({ ...shown.value, doneOn: undefined });
            }}
            style={[styles.undo, { backgroundColor: color.ink, boxShadow: elevation.float }]}
          >
            <Text variant="callout" weight="heavy" style={{ color: color.canvas }}>
              Rückgängig
            </Text>
          </Press>
        </Arrive>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", right: Tokens.layout.margin },
  undo: {
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.lg,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
});

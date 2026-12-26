import { useAtomValue } from "@effect/atom-react";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { RoutePress } from "../../ui/navigation/RouteLink.tsx";
import { useArrangement } from "../../ui/navigation/useArrangement.ts";
import { KeysState } from "../keys/KeysState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Avatar } from "./Avatar.tsx";
import { Profile } from "./Profile.ts";

/** Who the student is, at the foot of the wide web page's rail, and a way to Profil. */
export function RailStudent() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountStudent accountId={accountId} />,
  });
}

/** Nothing until the device has read the name, or while it can't: the tab above leads to Profil too. */
function AccountStudent({ accountId }: { readonly accountId: string }) {
  const { color } = Theme.useTheme();
  const beside = useArrangement() === "sidebar";
  const { name, gradeLevel } = Profile.facts(useAtomValue(OnboardingState.reading(accountId)));

  if (Option.isNone(name)) return null;

  const level = Option.map(gradeLevel, (value) => `Jahrgang ${String(value)}`);

  return (
    <RoutePress
      href="/profil"
      aria-label={[name.value, ...Option.toArray(level), "Profil"].join(", ")}
      style={[styles.student, beside ? styles.beside : styles.below]}
    >
      <Avatar name={name} size="small" />
      <View style={styles.words}>
        <Text
          variant={beside ? "headline" : "footnote"}
          weight="black"
          style={beside ? null : styles.centred}
        >
          {name.value}
        </Text>
        {beside && Option.isSome(level) ? (
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {level.value}
          </Text>
        ) : null}
      </View>
    </RoutePress>
  );
}

const styles = StyleSheet.create({
  student: {
    minHeight: Tokens.layout.minTarget,
    maxWidth: "100%",
    alignItems: "center",
    borderRadius: Tokens.radius.field,
    cursor: "pointer",
  },
  beside: { flexDirection: "row", gap: Tokens.space.md, paddingHorizontal: Tokens.space.lg },
  below: { gap: Tokens.space.xs, paddingHorizontal: Tokens.space.xs },
  // A name longer than the rail breaks within a word.
  words: { flexShrink: 1, maxWidth: "100%" },
  centred: { textAlign: "center" },
});

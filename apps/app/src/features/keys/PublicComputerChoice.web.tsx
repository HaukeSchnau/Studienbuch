import { useAtom } from "@effect/atom-react";
import { Checkable } from "@stu/ui/Checkable";
import { Icon } from "@stu/ui/Icon";
import { Paper } from "@stu/ui/Paper";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { publicComputer } from "../../infra/device/public-computer.ts";
import { SkyText } from "../../ui/Scene.tsx";
import { AccountState } from "../account/AccountState.ts";
import type { PublicComputerChoiceProps } from "./PublicComputerChoice.tsx";

// Legal's words, both of them (25.12.2026).
const label = "Öffentlicher Computer, den auch andere nutzen";

const meaning =
  "Deine Einträge bleiben nicht auf diesem Computer. Du entsperrst dein Notizbuch bei jedem Besuch neu. Schließ am Ende alle Browserfenster.";

/**
 * "Öffentlicher Computer, den auch andere nutzen" (D44): the account that signs in next keeps nothing
 * on this computer, and the notebook unlocks again on every visit. An account the device holds already
 * stays where it is, so the choice shows only while the device holds none, and holds while a sign-in
 * runs. Once it is ticked, what it means stands below and is read out.
 */
export function PublicComputerChoice({ onWhite = false }: PublicComputerChoiceProps) {
  const [checked, setChecked] = useAtom(publicComputer);
  const access = AccountState.useAccess();
  const attempting = AccountState.useAttempting();
  const { color } = Theme.useTheme();

  if (access !== "signed-out") return null;

  return (
    <View style={styles.choice}>
      <Checkable
        kind="checkbox"
        checked={checked}
        onPress={() => setChecked(!checked)}
        disabled={attempting}
        style={() => styles.row}
      >
        <View
          style={[
            styles.box,
            checked ? styles.ticked : null,
            onWhite ? { borderColor: color.ink } : null,
          ]}
        >
          {checked ? <Icon name="check" color={Tokens.color.light.accent} size={18} /> : null}
        </View>
        {onWhite ? (
          <Text variant="sky" style={styles.label}>
            {label}
          </Text>
        ) : (
          <SkyText style={styles.label}>{label}</SkyText>
        )}
      </Checkable>
      <View accessibilityLiveRegion="polite">
        {checked ? (
          <Paper>
            <Text variant="subhead">{meaning}</Text>
          </Paper>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  choice: { gap: Tokens.space.xs },
  row: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: Tokens.space.md,
  },
  box: {
    width: 26,
    height: 26,
    borderRadius: 7,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  label: { flexShrink: 1 },
  ticked: { backgroundColor: "#FFFFFF" },
});

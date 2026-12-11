import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { storageFailed } from "./storage-failed.ts";

/**
 * In place of every screen when the device's storage failed at start: its keychain
 * (`Account.access`), so it can't tell whether an account is signed in, or in a browser that
 * refuses the device's lock (`DeviceGate`). It says why and how to start again.
 */
export function StorageFailedScreen() {
  const { problem, hint, reload } = storageFailed;

  return (
    <View role="main" style={styles.main}>
      <HeroScreen title="Moin!" subtitle={problem}>
        <Card style={styles.card}>
          <Text>{hint}</Text>
          {Option.match(reload, {
            onNone: () => null,
            onSome: (onPress) => <Button label="Neu laden" onPress={onPress} />,
          })}
        </Card>
      </HeroScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1 },
  card: { padding: Tokens.layout.cardPadding, gap: Tokens.space.lg, alignItems: "flex-start" },
});

import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
// oxlint-disable-next-line studienbuch/import-boundaries -- this gate is a screen, not an adapter; moving it out of infra/ removes this line
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { Text } from "@stu/ui/Text";
import { TabOwner } from "./TabOwner.ts";
import { VirtualDevice } from "./VirtualDevice.ts";

/**
 * Renders the app only in the tab that owns this device's database (ADR 0014). Every other tab of
 * the device waits here until someone presses "Hier verwenden", and shows why when the owner
 * stays. A browser that refuses the lock gets `blocked`. Suspends while the browser decides.
 */
export function DeviceGate({
  children,
  blocked,
}: {
  readonly children: ReactNode;
  readonly blocked: ReactNode;
}) {
  const { state, refused, takeOver } = TabOwner.useOwnership(VirtualDevice.current);

  if (state === "owner") return children;

  if (state === "blocked") return blocked;

  return (
    <View role="main" style={styles.main}>
      <HeroScreen title="Moin!" subtitle="Studienbuch ist in einem anderen Tab geöffnet.">
        <Card style={styles.card}>
          <Text>
            {Option.match(VirtualDevice.name, {
              onNone: () =>
                "Studienbuch arbeitet immer nur in einem Tab, damit nichts durcheinandergerät.",
              onSome: (name) =>
                `Gerät ${name} arbeitet immer nur in einem Tab, damit nichts durcheinandergerät.`,
            })}
          </Text>
          {Option.match(refused, {
            onNone: () => null,
            onSome: (reason) => <Text role="alert">{reason}</Text>,
          })}
          <Button label="Hier verwenden" busy={state === "taking over"} onPress={takeOver} />
        </Card>
      </HeroScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1 },
  card: { padding: Tokens.layout.cardPadding, gap: Tokens.space.lg, alignItems: "flex-start" },
});

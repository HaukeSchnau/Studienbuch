import { useAtom, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ErrorBoundaryProps, useRouter, useSegments } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { CrashReports } from "../../infra/crashes/CrashReports.ts";
import { restart } from "../../infra/lifecycle/restart.ts";
import { AppTheme } from "../../ui/AppTheme.tsx";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { PublicComputerGuard } from "../account/PublicComputerGuard.tsx";
import { StorageFailedScreen } from "../account/StorageFailedScreen.tsx";
import { CrashedState } from "./CrashedState.ts";

/**
 * Reports the error a screen threw while it rendered, on the route it threw on. The router starts
 * afresh under the crash screen, so its later routes say nothing about the crash.
 */
export function useRenderCrash(error: Error) {
  const segments = useSegments();

  const report = useStableCallback(() => {
    CrashReports.device.at(segments);
    CrashReports.device.caught("render", error);
  });

  useEffect(() => report(), [report]);
}

/** Whether this is the second crash in a row, and what leaves for the Übersicht. */
export function useLeaving(retry: () => Promise<void>) {
  const router = useRouter();
  const [left, setLeft] = useAtom(CrashedState.left);
  const [again] = useState(left);

  const leave = () => {
    setLeft(true);
    router.replace("/");
    void retry();
  };

  return { again, leave };
}

/**
 * In place of every screen when one of them can't render. It leads to the Übersicht rather than
 * back to the screen that failed, and restarts the app when that didn't help. A device that can't
 * read its storage says that instead.
 */
export function CrashedScreen({ error, retry }: ErrorBoundaryProps) {
  const entries = useAtomValue(CrashedState.entries);
  const { again, leave } = useLeaving(retry);

  const failed =
    entries === "keychain" || entries === "database" ? entries : CrashedState.failedBy(error);

  useRenderCrash(error);

  return (
    <AppTheme>
      {/* The root layout's guard went with the layout. */}
      <PublicComputerGuard />
      {failed !== undefined ? (
        <StorageFailedScreen what={failed} />
      ) : (
        <View role="main" style={styles.main}>
          <HeroScreen title="Moin!" subtitle="Hier ist etwas schiefgegangen.">
            <Card style={styles.card}>
              {entries === "readable" ? <Text>Was du gespeichert hast, ist noch da.</Text> : null}
              {again ? (
                <Button label="Neu starten" onPress={restart} />
              ) : (
                <Button label="Zur Übersicht" onPress={leave} />
              )}
            </Card>
          </HeroScreen>
        </View>
      )}
    </AppTheme>
  );
}

const styles = StyleSheet.create({
  main: { flex: 1 },
  card: { padding: Tokens.layout.cardPadding, gap: Tokens.space.lg, alignItems: "flex-start" },
});

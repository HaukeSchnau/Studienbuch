import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { Theme } from "@stu/ui/Theme";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { CoverMark } from "../../infra/device/CoverMark.tsx";
import { AppLockState } from "./AppLockState.ts";
import { LockScreen } from "./LockScreen.tsx";

/**
 * The app's routes behind the lock (`AppLockState.view`). While it's locked, or still reading
 * whether it is on, the routes aren't mounted at all, so no screen, system sheet, link or screen
 * reader reaches the account, and after unlocking the app starts again from its first screen. The
 * mark beside them lifts the native cover once what a return shows is mounted.
 */
export function AppLockGate({ children }: { readonly children: ReactNode }) {
  const { color } = Theme.useTheme();
  const view = useAtomValue(AppLockState.view);
  const returns = useAtomValue(AppLockState.returns);

  useAtomMount(AppLockState.cover);

  return (
    <>
      {view === "loading" ? (
        <View style={[styles.blank, { backgroundColor: color.canvas }]} />
      ) : view === "locked" ? (
        <LockScreen />
      ) : (
        children
      )}
      <CoverMark token={returns} />
    </>
  );
}

const styles = StyleSheet.create({ blank: { flex: 1 } });

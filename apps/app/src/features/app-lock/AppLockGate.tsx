import { useAtomMount, useAtomValue } from "@effect/atom-react";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { CoverMark } from "../../infra/device/CoverMark.tsx";
import { AppLockState } from "./AppLockState.ts";
import { LockScreen } from "./LockScreen.tsx";

/**
 * The app's routes behind the lock. Until the owner confirmed they aren't mounted at all, so no screen,
 * link or screen reader reaches the account, and the app starts again from its first screen. Then they
 * mount under the lock screen, which opens on them. The mark lifts the native cover after a return.
 */
export function AppLockGate({ children }: { readonly children: ReactNode }) {
  const view = useAtomValue(AppLockState.view);
  const returns = useAtomValue(AppLockState.returns);
  const lockings = useAtomValue(AppLockState.lockings);

  useAtomMount(AppLockState.cover);

  return (
    <>
      {view === "loading" ? <View style={styles.blank} /> : view === "locked" ? null : children}
      {view === "locked" || view === "opening" ? (
        <LockScreen key={lockings} confirmed={view === "opening"} />
      ) : null}
      <CoverMark token={returns} />
    </>
  );
}

const styles = StyleSheet.create({
  // The splash screen's colour in app.config.ts, in light and dark, so the start shows no step here.
  blank: { flex: 1, backgroundColor: "#6DB868" },
});

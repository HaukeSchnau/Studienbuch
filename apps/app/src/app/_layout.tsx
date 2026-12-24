import { Stack } from "expo-router";
import { Suspense } from "react";

import { ForgetWhenDeleted } from "../features/account/AccountGates.tsx";
import { PublicComputerGuard } from "../features/account/PublicComputerGuard.tsx";
import { StorageFailedScreen } from "../features/account/StorageFailedScreen.tsx";
import { AppLockGate } from "../features/app-lock/AppLockGate.tsx";
import { HeldCrashReports } from "../features/diagnostics/HeldCrashReports.tsx";
import { KeyUpkeep } from "../features/keys/KeyUpkeep.tsx";
import { CrashRoute } from "../infra/crashes/CrashRoute.tsx";
import { DeviceGate } from "../infra/device/DeviceGate.tsx";
import { CheckForUpdates } from "../infra/updates/ApplyUpdates.tsx";
import { AppTheme } from "../ui/AppTheme.tsx";

export { CrashedScreen as ErrorBoundary } from "../features/diagnostics/CrashedScreen.tsx";

export default function RootLayout() {
  return (
    <AppTheme>
      <CheckForUpdates />
      <CrashRoute />
      <Suspense fallback={null}>
        <DeviceGate blocked={<StorageFailedScreen />}>
          <ForgetWhenDeleted />
          <PublicComputerGuard />
          <HeldCrashReports />
          <AppLockGate>
            <KeyUpkeep />
            <Stack screenOptions={{ headerShown: false }} />
          </AppLockGate>
        </DeviceGate>
      </Suspense>
    </AppTheme>
  );
}

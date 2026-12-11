import { Stack } from "expo-router";
import { Suspense } from "react";

import { ForgetWhenDeleted } from "../features/account/AccountGates.tsx";
import { PublicComputerGuard } from "../features/account/PublicComputerGuard.tsx";
import { AppLockGate } from "../features/app-lock/AppLockGate.tsx";
import { DeviceGate } from "../infra/device/DeviceGate.tsx";
import { AppTheme } from "../ui/AppTheme.tsx";

export default function RootLayout() {
  return (
    <AppTheme>
      <Suspense fallback={null}>
        <DeviceGate>
          <ForgetWhenDeleted />
          <PublicComputerGuard />
          <AppLockGate>
            <Stack screenOptions={{ headerShown: false }} />
          </AppLockGate>
        </DeviceGate>
      </Suspense>
    </AppTheme>
  );
}

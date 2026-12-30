import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { Stack } from "expo-router";
import { Suspense } from "react";

import { ForgetWhenDeleted, SchoolEndedGate } from "../features/account/AccountGates.tsx";
import { PublicComputerGuard } from "../features/account/PublicComputerGuard.tsx";
import { StorageFailedScreen } from "../features/account/StorageFailedScreen.tsx";
import { AppLockGate } from "../features/app-lock/AppLockGate.tsx";
import { HeldCrashReports } from "../features/diagnostics/HeldCrashReports.tsx";
import { PhotoUpkeep } from "../features/homework/PhotoUpkeep.tsx";
import { KeyUpkeep } from "../features/keys/KeyUpkeep.tsx";
import { LessonFlightLayer } from "../features/timetable/LessonFlightLayer.tsx";
import { CrashRoute } from "../infra/crashes/CrashRoute.tsx";
import { DeviceGate } from "../infra/device/DeviceGate.tsx";
import { CheckForUpdates } from "../infra/updates/ApplyUpdates.tsx";
import { AppTheme } from "../ui/AppTheme.tsx";
import { GestureRoot } from "../ui/GestureRoot.tsx";
import { AppStack } from "../ui/navigation/AppStack.tsx";

export { CrashedScreen as ErrorBoundary } from "../features/diagnostics/CrashedScreen.tsx";

export default function RootLayout() {
  const still = useReducedMotion();

  return (
    <GestureRoot>
      <AppTheme>
        <CheckForUpdates />
        <CrashRoute />
        <Suspense fallback={null}>
          <DeviceGate blocked={<StorageFailedScreen />}>
            <ForgetWhenDeleted />
            <PublicComputerGuard />
            <HeldCrashReports />
            <AppLockGate>
              <SchoolEndedGate>
                <KeyUpkeep />
                <PhotoUpkeep />
                <AppStack screenOptions={{ headerShown: false }}>
                  {/* Not swiped away: a stroke across the field would be a swipe back on iOS. It fades,
                      as it is the same slip as on the page below, where one line grows. */}
                  <Stack.Screen
                    name="(sign)"
                    options={{
                      presentation: "fullScreenModal",
                      // A screen's own animation goes before what `AppStack` says.
                      animation: still ? "none" : "fade",
                    }}
                  />
                  {/* The way in goes on in the tabs' gates, so nothing slides between the two. */}
                  <Stack.Screen name="(tabs)" options={{ animation: "none" }} />
                </AppStack>
                <LessonFlightLayer />
              </SchoolEndedGate>
            </AppLockGate>
          </DeviceGate>
        </Suspense>
      </AppTheme>
    </GestureRoot>
  );
}

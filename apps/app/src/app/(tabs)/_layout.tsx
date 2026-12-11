import { SignedIn } from "../../features/account/AccountGates.tsx";
import { DeviceNaming } from "../../features/devices/DeviceNaming.tsx";
import { StorageCheck } from "../../features/diagnostics/StorageCheck.tsx";
import { AccountNotice } from "../../features/keys/AccountNotice.tsx";
import { OnboardingGate } from "../../features/onboarding/OnboardingGate.tsx";
import { AppTabs } from "../../ui/navigation/AppTabs.tsx";

export default function TabsLayout() {
  return (
    <SignedIn>
      <DeviceNaming />
      <StorageCheck />
      <AccountNotice>
        <OnboardingGate>
          <AppTabs />
        </OnboardingGate>
      </AccountNotice>
    </SignedIn>
  );
}

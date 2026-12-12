import { SignedIn } from "../../features/account/AccountGates.tsx";
import { DeviceNaming } from "../../features/devices/DeviceNaming.tsx";
import { AccountNotice } from "../../features/keys/AccountNotice.tsx";
import { OnboardingGate } from "../../features/onboarding/OnboardingGate.tsx";
import { ApplyUpdates } from "../../infra/updates/ApplyUpdates.tsx";
import { AppTabs } from "../../ui/navigation/AppTabs.tsx";

export default function TabsLayout() {
  return (
    <SignedIn>
      <DeviceNaming />
      <AccountNotice>
        <OnboardingGate>
          <ApplyUpdates />
          <AppTabs />
        </OnboardingGate>
      </AccountNotice>
    </SignedIn>
  );
}

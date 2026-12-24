import { SignedIn } from "../../features/account/AccountGates.tsx";
import { DeviceNaming } from "../../features/devices/DeviceNaming.tsx";
import { UpdateNotice } from "../../features/device-status/UpdateNotice.tsx";
import { AccountNotice } from "../../features/keys/AccountNotice.tsx";
import { OnboardingGate } from "../../features/onboarding/OnboardingGate.tsx";
import { ApplyUpdates } from "../../infra/updates/ApplyUpdates.tsx";
import { AppTabs } from "../../ui/navigation/AppTabs.tsx";

export default function TabsLayout() {
  return (
    <SignedIn>
      <DeviceNaming />
      <UpdateNotice>
        <AccountNotice>
          <OnboardingGate>
            <ApplyUpdates />
            <AppTabs />
          </OnboardingGate>
        </AccountNotice>
      </UpdateNotice>
    </SignedIn>
  );
}

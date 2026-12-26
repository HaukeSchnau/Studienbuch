import { SignedIn } from "../../features/account/AccountGates.tsx";
import { UpdateNotice } from "../../features/device-status/UpdateNotice.tsx";
import { DeviceNaming } from "../../features/ways-in/DeviceNaming.tsx";
import { AccountNotice } from "../../features/keys/AccountNotice.tsx";
import { OnboardingGate } from "../../features/onboarding/OnboardingGate.tsx";
import { ComesBack } from "../../features/profile/ComesBack.tsx";
import { RailStudent } from "../../features/profile/RailStudent.tsx";
import { ApplyUpdates } from "../../infra/updates/ApplyUpdates.tsx";
import { AppTabs } from "../../ui/navigation/AppTabs.tsx";
import { useTabTick } from "../../ui/navigation/useTabTick.ts";
import { InPlaceOfTabs } from "../../ui/InPlaceOfTabs.tsx";

// Without a named start, a tab bar that comes back, as after the first start's steps, opens its first
// tab by name: Noten.
export const unstable_settings = { anchor: "(uebersicht)" };

export default function TabsLayout() {
  useTabTick();

  return (
    <SignedIn>
      <DeviceNaming />
      <UpdateNotice>
        <InPlaceOfTabs>
          <AccountNotice>
            <OnboardingGate>
              <ApplyUpdates />
              <ComesBack />
              <AppTabs student={<RailStudent />} />
            </OnboardingGate>
          </AccountNotice>
        </InPlaceOfTabs>
      </UpdateNotice>
    </SignedIn>
  );
}

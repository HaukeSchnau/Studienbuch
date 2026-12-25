import { Slot } from "expo-router";

import { SignedOut } from "../../features/account/AccountGates.tsx";

// The code comes first, as on the old web: a link straight to a later step still has "Moin!" to go
// back to.
export const unstable_settings = { anchor: "aktivieren" };

/**
 * Every step before an account is signed in. Each draws its own scene (`Scene`), and the backpack
 * walks on from where the last one left it (`Walk`).
 */
export default function AuthLayout() {
  return (
    <SignedOut>
      <Slot />
    </SignedOut>
  );
}

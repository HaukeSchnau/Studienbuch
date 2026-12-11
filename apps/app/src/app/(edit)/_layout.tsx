import { Stack } from "expo-router";

import { SignedIn } from "../../features/account/AccountGates.tsx";

// Profil's edit, over the whole screen in the first start's frame, as legacy opened it. AuthShell
// draws the way back on iOS; Android has its system back and the browser its history.
export default function EditLayout() {
  return (
    <SignedIn>
      <Stack screenOptions={{ headerShown: false }} />
    </SignedIn>
  );
}

import { Slot } from "expo-router";

import { SignedIn } from "../../features/account/AccountGates.tsx";

// The pages a parent or teacher signs on, over the whole screen, so whoever holds the student's
// device sees what they sign and nothing else of the app.
export default function SignLayout() {
  return (
    <SignedIn>
      <Slot />
    </SignedIn>
  );
}

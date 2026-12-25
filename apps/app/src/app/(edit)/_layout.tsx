import { SignedIn } from "../../features/account/AccountGates.tsx";
import { AppStack } from "../../ui/navigation/AppStack.tsx";

// Profil's edit, over the whole screen in the first start's frame, as legacy opened it. AuthShell
// draws the way back on iOS; Android has its system back and the browser its history.
export default function EditLayout() {
  return (
    <SignedIn>
      <AppStack screenOptions={{ headerShown: false }} />
    </SignedIn>
  );
}

import { Platform } from "react-native";

import { SignedOut } from "../../features/account/AccountGates.tsx";
import { AppStack } from "../../ui/navigation/AppStack.tsx";

// The passkey device check (PasskeyCheckScreen.tsx) stays outside the sign-in card. On iOS
// the header only adds a back button above its title.
export default function CheckLayout() {
  return (
    <SignedOut>
      <AppStack
        screenOptions={{
          headerShown: Platform.OS === "ios",
          headerTransparent: true,
          headerTitle: "",
          headerBackButtonDisplayMode: "minimal",
        }}
      />
    </SignedOut>
  );
}

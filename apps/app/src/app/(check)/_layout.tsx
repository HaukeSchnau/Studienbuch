import { Stack } from "expo-router";
import { Platform } from "react-native";

import { SignedOut } from "../../features/account/AccountGates.tsx";

// The passkey device check (PasskeyCheckScreen.tsx) stays outside the sign-in card. On iOS
// the header only adds a back button above its title.
export default function CheckLayout() {
  return (
    <SignedOut>
      <Stack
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

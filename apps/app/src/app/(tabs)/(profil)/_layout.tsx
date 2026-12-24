import { Stack } from "expo-router";
import { Platform } from "react-native";

import { StackOptions } from "../../../ui/navigation/StackOptions.ts";
import { AppStack } from "../../../ui/navigation/AppStack.tsx";

// A link straight to /diagnose or /selbsttest still opens on top of Profil, so back leads somewhere.
export const unstable_settings = { anchor: "profil" };

const { overHero } = StackOptions;

export default function ProfileLayout() {
  return (
    <AppStack
      screenOptions={{ headerBackButtonDisplayMode: "minimal", headerShadowVisible: false }}
    >
      <Stack.Screen name="profil" options={{ title: "Profil", headerShown: false }} />
      <Stack.Screen name="diagnose" options={{ title: "Diagnose", ...overHero }} />
      <Stack.Screen name="geraete" options={{ title: "Geräte", ...overHero }} />
      <Stack.Screen name="e-mail-adresse" options={{ title: "E-Mail-Adresse", ...overHero }} />
      <Stack.Screen name="konto-loeschen" options={{ title: "Konto löschen", ...overHero }} />
      <Stack.Screen name="ueber" options={{ title: "Über die App", ...overHero }} />
      <Stack.Screen name="lizenzen" options={{ title: "Open-Source-Lizenzen", ...overHero }} />
      <Stack.Screen name="lizenz" options={{ title: "Lizenz", ...overHero }} />
      <Stack.Screen
        name="selbsttest"
        options={{ title: "Verschlüsselung", headerLargeTitle: Platform.OS === "ios" }}
      />
    </AppStack>
  );
}

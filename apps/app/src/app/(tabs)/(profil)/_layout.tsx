import { Stack } from "expo-router";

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
      {/* Pages that draw their own way back. */}
      <Stack.Screen name="diagnose" options={{ title: "Diagnose", headerShown: false }} />
      <Stack.Screen name="geraete" options={{ title: "Geräte", ...overHero }} />
      <Stack.Screen
        name="e-mail-adresse"
        options={{ title: "E-Mail-Adresse", headerShown: false }}
      />
      <Stack.Screen
        name="konto-loeschen"
        options={{ title: "Konto löschen", headerShown: false }}
      />
      <Stack.Screen
        name="neues-halbjahr"
        options={{ title: "Neues Halbjahr", headerShown: false }}
      />
      <Stack.Screen
        name="profil-bearbeiten/index"
        options={{ title: "Profil bearbeiten", headerShown: false }}
      />
      <Stack.Screen
        name="profil-bearbeiten/kurse"
        options={{ title: "Kurse", headerShown: false }}
      />
      <Stack.Screen name="ueber" options={{ title: "Über die App", headerShown: false }} />
      <Stack.Screen
        name="lizenzen"
        options={{ title: "Open-Source-Lizenzen", headerShown: false }}
      />
      <Stack.Screen name="lizenz" options={{ title: "Lizenz", headerShown: false }} />
      <Stack.Screen name="selbsttest" options={{ title: "Verschlüsselung", headerShown: false }} />
    </AppStack>
  );
}

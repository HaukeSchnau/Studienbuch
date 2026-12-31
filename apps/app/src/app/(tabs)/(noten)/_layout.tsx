import { Stack } from "expo-router";

import { StackOptions } from "../../../ui/navigation/StackOptions.ts";
import { AppStack } from "../../../ui/navigation/AppStack.tsx";

// A link straight to a course or a grade still opens on top of Noten, so back leads somewhere.
export const unstable_settings = { anchor: "noten/index" };

/**
 * Noten's stack: the tab, a course's page over it, and the grade sheet over that. An exam result's
 * sheet opens over the tab.
 */
export default function GradesLayout() {
  const sheet = StackOptions.useSheet();

  return (
    <AppStack
      screenOptions={{ headerBackButtonDisplayMode: "minimal", headerShadowVisible: false }}
    >
      <Stack.Screen name="noten/index" options={{ title: "Noten", headerShown: false }} />
      {/* These draw their own way back. */}
      <Stack.Screen name="noten/[courseId]/index" options={{ title: "Kurs", headerShown: false }} />
      <Stack.Screen
        name="kurse-eintragen"
        options={{ title: "Kurse eintragen", headerShown: false }}
      />
      <Stack.Screen name="noten/neu" options={sheet("Note eintragen", true)} />
      <Stack.Screen name="noten/[courseId]/neu" options={sheet("Note eintragen", true)} />
      <Stack.Screen name="noten/[courseId]/[id]" options={sheet("Note bearbeiten", true)} />
      <Stack.Screen name="noten/pruefung/[subjectId]" options={sheet("Prüfungsergebnis", true)} />
    </AppStack>
  );
}

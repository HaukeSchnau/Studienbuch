import { Stack } from "expo-router";

import { StackOptions } from "../../../ui/navigation/StackOptions.ts";
import { AppStack } from "../../../ui/navigation/AppStack.tsx";

// One stack per tab. A link straight to a lesson or a homework page still opens on top of the tab's
// first screen, so back leads somewhere.
export const unstable_settings = { uebersicht: { anchor: "index" }, woche: { anchor: "woche" } };

/**
 * The stacks of the Übersicht and Meine Woche. The lesson sheet, homework's and Fehlzeiten's pages
 * open in the tab they were opened from, and back returns there: a link without a group resolves to the
 * current tab's copy. `segment` names the tab, as `(uebersicht)`.
 */
export default function PlannerLayout({ segment }: { readonly segment: string }) {
  // The add and edit sheet, and the lesson's.
  const sheet = StackOptions.useSheet();
  const headed = StackOptions.useHeadedSheet();

  return (
    <AppStack
      screenOptions={{ headerBackButtonDisplayMode: "minimal", headerShadowVisible: false }}
    >
      {/* The hero carries the title, and in Meine Woche the week arrows. Without toolbar buttons
          yet, an empty header row would only push it down (the mock keeps the row for its "+"). */}
      {segment === "(woche)" ? (
        <Stack.Screen name="woche" options={{ title: "Meine Woche", headerShown: false }} />
      ) : (
        <Stack.Screen name="index" options={{ title: "Übersicht", headerShown: false }} />
      )}
      {segment === "(uebersicht)" ? (
        <Stack.Screen
          name="neues-halbjahr"
          options={{ title: "Neues Halbjahr", headerShown: false }}
        />
      ) : null}
      {/* Homework's pages draw their own way back. */}
      <Stack.Screen
        name="hausaufgaben/index"
        options={{
          title: "Hausaufgaben",
          headerShown: false,
          // From iOS 26 on, a swipe back starts anywhere on a page. Here a row takes it, so the way
          // back starts at the left edge alone.
          fullScreenGestureEnabled: false,
        }}
      />
      <Stack.Screen
        name="hausaufgaben/[id]/index"
        // The sheet is pushed to the right too.
        options={{ title: "Hausaufgabe", headerShown: false, fullScreenGestureEnabled: false }}
      />
      <Stack.Screen name="fehlzeiten/index" options={{ title: "Fehlzeiten", headerShown: false }} />
      <Stack.Screen
        name="fehlzeiten/[id]/unterschriften"
        options={{ title: "Unterschriften", headerShown: false }}
      />
      <Stack.Screen name="stunden/[id]" options={headed("Stunde")} />
      <Stack.Screen name="hausaufgaben/neu" options={sheet("Hausaufgabe hinzufügen", true)} />
      <Stack.Screen
        name="hausaufgaben/[id]/bearbeiten"
        options={sheet("Hausaufgabe bearbeiten", true)}
      />
      <Stack.Screen name="fehlzeiten/neu" options={sheet("Fehlzeit eintragen", true)} />
    </AppStack>
  );
}

import { Stack } from "expo-router";

export function PlannerLayout() {
  return (
    // oxlint-disable-next-line studienbuch/no-raw-stack -- fixture: a layout with expo-router's own Stack
    <Stack>
      <Stack.Screen name="woche" />
    </Stack>
  );
}

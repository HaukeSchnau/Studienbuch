import { expect, it } from "@effect/vitest";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../../infra/testing/render.tsx";
import { AppStack } from "./AppStack.tsx";

const open = (at: string) =>
  render(<Text>Unten</Text>, {
    at,
    anchor: "index",
    routes: {
      _layout: () => (
        <AppStack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="seite" />
          <Stack.Screen name="blatt" options={{ presentation: "transparentModal" }} />
        </AppStack>
      ),
      seite: () => <Text>Seite</Text>,
      blatt: () => <Text>Blatt</Text>,
    },
  });

it("builds the page that another one covers from the start after it", async () => {
  await using view = await open("/seite");
  const below = view.getByText("Unten");

  await expect.element(view.getByText("Seite")).toBeVisible();
  expect(below.elements().length).toBe(0);
  await expect.poll(() => below.elements().length, { timeout: 5000 }).toBe(1);
});

it("builds it at once on the way back, and below a sheet", async () => {
  {
    await using view = await open("/seite");
    await expect.element(view.getByText("Seite")).toBeVisible();
    router.back();
    await expect.element(view.getByText("Unten")).toBeVisible();
  }

  await using view = await open("/blatt");
  await expect.element(view.getByText("Blatt")).toBeVisible();
  expect(view.getByText("Unten").elements().length).toBe(1);
});

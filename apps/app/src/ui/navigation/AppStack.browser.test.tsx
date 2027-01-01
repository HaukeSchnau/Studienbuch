import { expect, it } from "@effect/vitest";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../../infra/testing/render.tsx";
import { AppStack } from "./AppStack.tsx";
import { type Transitions, useUnderneath } from "./useUnderneath.ts";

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

// Only iOS says this, while the finger still moves the page above and nothing has the focus yet.
it("builds it as soon as it starts to show under a finger", async () => {
  const told = new Set<Parameters<Transitions["addListener"]>[1]>();

  const navigation: Transitions = {
    addListener: (_type, listener) => {
      told.add(listener);

      return () => told.delete(listener);
    },
  };

  function Below() {
    return useUnderneath(navigation, () => true) ? <Text>Unten</Text> : null;
  }

  await using view = await render(<Text>Start</Text>, {
    at: "/seite",
    anchor: "index",
    routes: {
      _layout: () => (
        <Stack>
          <Stack.Screen name="index" />
          <Stack.Screen name="seite" />
        </Stack>
      ),
      index: Below,
      seite: () => <Text>Seite</Text>,
    },
  });

  await expect.element(view.getByText("Seite")).toBeVisible();
  const below = view.getByText("Unten");

  const tell = (closing: boolean) => {
    for (const listener of told) listener({ data: { closing } });
  };

  tell(true);
  expect(below.elements().length).toBe(0);
  tell(false);
  await expect.poll(() => below.elements().length, { timeout: 500 }).toBe(1);
});

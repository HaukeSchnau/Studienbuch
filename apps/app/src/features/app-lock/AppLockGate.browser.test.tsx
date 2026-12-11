import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../../infra/testing/render.tsx";

// `AppLockGate` promises that unlocking after a long absence starts on the first screen, and it
// keeps that promise only by unmounting the routes: Expo Router then seeds the root navigator
// afresh. This pins that behaviour of the router, so an upgrade that keeps the old state fails here.

const open = Atom.make(true);

const Gate = () =>
  useAtomValue(open) ? <Stack screenOptions={{ headerShown: false }} /> : <Text>Gesperrt</Text>;

it("a route tree unmounted while locked comes back on its first screen", async () => {
  const registry = AtomRegistry.make();

  await using view = await render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => (
        <RegistryContext.Provider value={registry}>
          <Gate />
        </RegistryContext.Provider>
      ),
      "hausaufgaben/[id]": () => <Text>Hausaufgabe</Text>,
    },
  });

  await expect.element(view.getByText("Übersicht")).toBeVisible();
  router.push("/hausaufgaben/1");
  await expect.element(view.getByText("Hausaufgabe")).toBeVisible();

  registry.set(open, false);
  await expect.element(view.getByText("Gesperrt")).toBeVisible();

  registry.set(open, true);
  await expect.element(view.getByText("Übersicht")).toBeVisible();
  await expect.element(view.getByText("Hausaufgabe")).not.toBeInTheDocument();
});

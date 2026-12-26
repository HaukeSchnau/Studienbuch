import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { router, Slot, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../../infra/testing/render.tsx";
import { Leave } from "./Leave.tsx";

const signedIn = Atom.make(true);

const Gate = () => (useAtomValue(signedIn) ? <Slot /> : <Leave href="/anmelden" />);

// A page left under the sign-in would send whoever goes back straight to it again.
it("nothing of the signed-in part lies under the sign-in", async () => {
  const registry = AtomRegistry.make();

  await using view = await render(<Text>Start</Text>, {
    routes: {
      _layout: () => (
        <RegistryContext.Provider value={registry}>
          <Stack screenOptions={{ headerShown: false }} />
        </RegistryContext.Provider>
      ),
      "(tabs)/_layout": Gate,
      "(tabs)/uebersicht": () => <Text>Übersicht</Text>,
      "(keys)/_layout": Gate,
      "(keys)/entsperren": () => <Text>Noch verschlossen</Text>,
      "(auth)/anmelden": () => <Text>Willkommen zurück!</Text>,
    },
  });

  await expect.element(view.getByText("Start")).toBeVisible();
  router.replace("/uebersicht");
  await expect.element(view.getByText("Übersicht")).toBeVisible();
  router.push("/entsperren");
  await expect.element(view.getByText("Noch verschlossen")).toBeVisible();

  registry.set(signedIn, false);
  await expect.element(view.getByText("Willkommen zurück!")).toBeVisible();

  expect(router.canGoBack()).toBe(false);
});

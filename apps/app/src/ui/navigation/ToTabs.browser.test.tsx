import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../../infra/testing/render.tsx";
import { ToTabs } from "./ToTabs.tsx";

const unlocked = Atom.make(false).pipe(Atom.keepAlive);

const Unlock = () => (useAtomValue(unlocked) ? <ToTabs /> : <Text>Noch verschlossen</Text>);

const open = async () => {
  const registry = AtomRegistry.make();

  const view = await render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => (
        <RegistryContext.Provider value={registry}>
          <Stack screenOptions={{ headerShown: false }} />
        </RegistryContext.Provider>
      ),
      "(keys)/entsperren": Unlock,
    },
  });

  await expect.element(view.getByText("Übersicht")).toBeVisible();

  return { view, registry, tabs: () => view.getByText("Übersicht").elements().length };
};

// New tabs above the open ones would answer the back key before the app closes.
it("leads back to the tabs that are open, and leaves nothing to go back to", async () => {
  const { view, registry, tabs } = await open();
  await using _ = view;

  router.push("/entsperren");
  await expect.element(view.getByText("Noch verschlossen")).toBeVisible();
  registry.set(unlocked, true);

  await expect.poll(() => window.location.pathname).toBe("/");
  await expect.poll(() => view.getByText("Noch verschlossen").elements().length).toBe(0);
  expect(tabs()).toBe(1);
  expect(router.canGoBack()).toBe(false);
});

it("opens the tabs where none are open", async () => {
  const { view, registry, tabs } = await open();
  await using _ = view;

  router.replace("/entsperren");
  await expect.element(view.getByText("Noch verschlossen")).toBeVisible();
  expect(tabs()).toBe(0);
  registry.set(unlocked, true);

  await expect.element(view.getByText("Übersicht")).toBeVisible();
  expect(router.canGoBack()).toBe(false);
});

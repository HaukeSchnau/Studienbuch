import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../infra/testing/render.tsx";
import { useIsOpen } from "./useIsOpen.ts";

const unlocked = Atom.make(true);

/** `AppLockGate`'s way to lock: the routes unmount, and nothing navigates. */
const Gate = () =>
  useAtomValue(unlocked) ? <Stack screenOptions={{ headerShown: false }} /> : <Text>Gesperrt</Text>;

const asked: Array<() => boolean> = [];

function Sheet() {
  asked.push(useIsOpen());

  return <Text>Unterschrift</Text>;
}

// A save asks once its refusal comes, which may be after its sheet has gone. Taken for open, the
// sheet would swallow the refusal.
it.each([
  ["left", () => router.back(), "Übersicht"],
  ["unmounted by the app lock", (registry) => registry.set(unlocked, false), "Gesperrt"],
] satisfies ReadonlyArray<
  [how: string, leave: (registry: AtomRegistry.AtomRegistry) => void, then: string]
>)("a sheet %s isn't open any more", async (_how, leave, then) => {
  const registry = AtomRegistry.make();

  await using view = await render(<Text>Übersicht</Text>, {
    routes: {
      _layout: () => (
        <RegistryContext.Provider value={registry}>
          <Gate />
        </RegistryContext.Provider>
      ),
      unterschrift: Sheet,
    },
  });

  await expect.element(view.getByText("Übersicht")).toBeVisible();
  router.push("/unterschrift");
  await expect.element(view.getByText("Unterschrift")).toBeVisible();

  const isOpen = asked.at(-1);

  expect(isOpen?.()).toBe(true);
  leave(registry);
  await expect.element(view.getByText(then)).toBeVisible();
  expect(isOpen?.()).toBe(false);
});

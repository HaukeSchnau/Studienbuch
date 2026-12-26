import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../infra/testing/render.tsx";
import { Walk } from "./Walk.ts";

const Where = () => <Text>{Walk.useUnderway() ? "auf dem Weg" : "in der App"}</Text>;

const SignIn = () => {
  Walk.useStretch("signIn");

  return <Text>Willkommen zurück!</Text>;
};

const Tabs = () => {
  Walk.useArrived();

  return <Text>Übersicht</Text>;
};

const Unlock = () => {
  Walk.useStretch("locked");

  return <Text>Noch verschlossen</Text>;
};

// The gate under it would take the tabs away, and with them what the student had open.
it("a scene above the open tabs doesn't count as the way in, and one after them does", async () => {
  const registry = AtomRegistry.make();

  await using view = await render(<SignIn />, {
    routes: {
      _layout: () => (
        <RegistryContext.Provider value={registry}>
          <Where />
          <Stack screenOptions={{ headerShown: false }} />
        </RegistryContext.Provider>
      ),
      "(tabs)/uebersicht": Tabs,
      "(keys)/entsperren": Unlock,
    },
  });

  const openTabs = () => view.getByText("Übersicht").elements().length;

  await expect.element(view.getByText("auf dem Weg")).toBeVisible();
  router.replace("/uebersicht");
  await expect.element(view.getByText("in der App")).toBeVisible();

  router.push("/entsperren");
  await expect.element(view.getByText("Noch verschlossen")).toBeVisible();
  await expect.element(view.getByText("in der App")).toBeVisible();

  // "Öffnen" puts new tabs above the ones that are open. Those stay when the new ones go.
  router.replace("/uebersicht");
  await expect.poll(openTabs).toBe(2);
  router.back();
  await expect.poll(openTabs).toBe(1);
  router.push("/entsperren");
  await expect.element(view.getByText("Noch verschlossen")).toBeVisible();
  await expect.element(view.getByText("in der App")).toBeVisible();

  // As after signing out.
  router.dismissAll();
  router.replace("/");
  await expect.element(view.getByText("Willkommen zurück!")).toBeVisible();
  await expect.element(view.getByText("auf dem Weg")).toBeVisible();
});

// As a new password on a signed-in device: nobody is on the way in there.
it("a scene off the way shows none of it and leaves it as it was", async () => {
  const Off = () => {
    const { from, to } = Walk.useStretch(undefined, false);

    return <Text>{`von ${String(from)} bis ${String(to)}`}</Text>;
  };

  await using view = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Where />
      <Off />
    </RegistryContext.Provider>,
  );

  await expect.element(view.getByText("von 0 bis 0")).toBeVisible();
  await expect.element(view.getByText("in der App")).toBeVisible();
});

it("the backpack leaps onto the wave once, at the step after a scene that had it in its picture", async () => {
  const At = ({
    step,
    walks,
  }: {
    readonly step: Walk.Step | undefined;
    readonly walks: boolean;
  }) => {
    const { from, backpack } = Walk.useStretch(step, walks);

    return <Text>{`${step ?? "wartet"} ${from.toFixed(3)} ${backpack}`}</Text>;
  };

  const registry = AtomRegistry.make();

  for (const [step, walks, says] of [
    ["code", true, "code -0.153 walks"],
    ["account", false, "account 0.117 none"],
    [undefined, true, "wartet 0.275 none"],
    ["card", true, "card 0.275 leaps"],
    [undefined, true, "wartet 0.438 walks"],
    ["name", true, "name 0.438 walks"],
  ] as const) {
    await using view = await render(
      <RegistryContext.Provider value={registry}>
        <At step={step} walks={walks} />
      </RegistryContext.Provider>,
    );

    await expect.element(view.getByText(says)).toBeVisible();
  }
});

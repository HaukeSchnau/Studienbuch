import { RegistryContext, useAtomSet } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { Pressable, Text } from "react-native";

import { render } from "../infra/testing/render.tsx";
import { useRunning } from "./useRunning.ts";

const started: Array<string> = [];

const save = Atom.fn((name: string) =>
  Effect.andThen(
    Effect.sync(() => started.push(name)),
    Effect.never,
  ),
);

function Save() {
  const run = useAtomSet(save);
  const running = useRunning(save);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        if (!running()) run("saved");
      }}
    >
      <Text>Speichern</Text>
    </Pressable>
  );
}

it("a second press before the screen drew the first one's run doesn't run again", async () => {
  await using view = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Save />
    </RegistryContext.Provider>,
  );

  const button = view.getByRole("button", { name: "Speichern" });
  await expect.element(button).toBeVisible();

  const element = button.element();

  if (!(element instanceof HTMLElement)) return expect.unreachable();

  // In one task, so React draws nothing in between.
  element.click();
  element.click();

  expect(started).toEqual(["saved"]);
});

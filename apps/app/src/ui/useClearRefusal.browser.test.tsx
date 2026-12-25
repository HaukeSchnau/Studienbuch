import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../infra/testing/render.tsx";
import { useClearRefusal } from "./useClearRefusal.ts";
import { useRunning } from "./useRunning.ts";

const started: Array<string> = [];

/** The first save is refused, and the second one runs on. */
const save = Atom.fn((name: string) =>
  Effect.suspend(() => {
    started.push(name);

    return started.length === 1 ? Effect.fail("refused") : Effect.never;
  }),
);

function Sheet() {
  const state = useAtomValue(save);
  const run = useAtomSet(save);
  const running = useRunning(save);
  const clear = useClearRefusal(save);

  return (
    <>
      <Button
        label="Speichern"
        onPress={() => {
          if (!running()) run("saved");
        }}
      />
      <Button label={state._tag} onPress={clear} />
    </>
  );
}

it("a change clears a refusal, but not a save that runs, or a second press would save twice", async () => {
  await using view = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <Sheet />
    </RegistryContext.Provider>,
  );

  const press = view.getByRole("button", { name: "Speichern" });

  await press.click();
  await view.getByRole("button", { name: "Failure" }).click();
  await expect.element(view.getByRole("button", { name: "Initial" })).toBeVisible();

  started.length = 0;
  await press.click();
  await expect.element(view.getByRole("button", { name: "Failure" })).toBeVisible();

  // The student corrects it, saves, and types on while the save runs.
  await press.click();
  await view.getByRole("button", { name: "Failure" }).click();
  await press.click();

  expect(started).toEqual(["saved", "saved"]);
});

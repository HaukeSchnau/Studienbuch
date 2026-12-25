import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { page } from "vite-plus/test/browser";

import { fakeTimers } from "../infra/testing/fake-timers.ts";
import { render } from "../infra/testing/render.tsx";
import { type Answer, useConfirm } from "./useConfirm.tsx";

const locked = Atom.make(false);

/** A homework's delete button as its page has it, asking while the notebook is readable. */
function Delete({
  answers,
  harmless = false,
}: {
  readonly answers: Array<Answer>;
  readonly harmless?: boolean;
}) {
  const confirm = useConfirm(!useAtomValue(locked));

  const ask = () =>
    confirm
      .ask({
        title: "Hausaufgabe löschen?",
        paragraphs: ["Vokabeln lernen"],
        proceed: "Löschen",
        harmless,
      })
      .then((answer) => answers.push(answer));

  return (
    <>
      <Button label="Hausaufgabe löschen" onPress={() => void ask()} />
      {confirm.dialog}
    </>
  );
}

// The question names the homework, so it mustn't stay open once the notebook locks.
it("closes an open question as cancel once it can't be asked any more", async () => {
  const registry = AtomRegistry.make();
  const answers: Array<Answer> = [];

  await using view = await render(
    <RegistryContext.Provider value={registry}>
      <Delete answers={answers} />
    </RegistryContext.Provider>,
  );

  await view.getByRole("button", { name: "Hausaufgabe löschen" }).click();
  await expect.element(page.getByText("Vokabeln lernen")).toBeVisible();

  registry.set(locked, true);

  await expect.element(page.getByText("Vokabeln lernen")).not.toBeInTheDocument();
  await expect.poll(() => answers).toEqual(["cancel"]);
});

// A double click opens the question and may land on its "Löschen", and a child may go on hammering.
it("takes the destructive answer only once nobody pressed for half a second", async () => {
  const answers: Array<Answer> = [];
  await using view = await render(<Delete answers={answers} />);
  const ask = view.getByRole("button", { name: "Hausaufgabe löschen" });

  await expect.element(ask).toBeVisible();

  using _ = fakeTimers();
  await ask.click();
  const proceed = page.getByRole("button", { name: "Löschen", exact: true });

  // Any longer interval would move the held clock. The async steps let React draw in between.
  await expect.element(proceed, { interval: 0 }).toBeDisabled();

  for (const wait of [400, 400, 400]) {
    await vi.advanceTimersByTimeAsync(wait);
    proceed.element().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  }

  await vi.advanceTimersByTimeAsync(499);
  await expect.element(proceed, { interval: 0 }).toBeDisabled();
  await vi.advanceTimersByTimeAsync(1);
  await expect.element(proceed, { interval: 0 }).toBeEnabled();

  await proceed.click();
  await expect.poll(() => answers).toEqual(["proceed"]);
});

it("lets a harmless question go on at once", async () => {
  await using view = await render(<Delete answers={[]} harmless />);
  const ask = view.getByRole("button", { name: "Hausaufgabe löschen" });

  await expect.element(ask).toBeVisible();

  using _ = fakeTimers();
  await ask.click();

  await expect
    .element(page.getByRole("button", { name: "Löschen", exact: true }), { interval: 0 })
    .toBeEnabled();
});

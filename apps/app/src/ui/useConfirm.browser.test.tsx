import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { page, userEvent, type Locator } from "vite-plus/test/browser";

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

/** Presses without a real click, because waiting for the browser would move the held clock. */
const open = (ask: Locator) =>
  ask.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));

// A double click opens the question and may land on its "Löschen", and a child may go on hammering.
it("takes the destructive answer only once nobody pressed for half a second", async () => {
  const answers: Array<Answer> = [];
  await using view = await render(<Delete answers={answers} />);
  const ask = view.getByRole("button", { name: "Hausaufgabe löschen" });

  await expect.element(ask).toBeVisible();

  using _ = fakeTimers();
  open(ask);
  const proceed = page.getByRole("button", { name: "Löschen", exact: true });

  // Any longer interval would move the held clock. The async steps let React draw in between.
  await expect.element(proceed, { interval: 0 }).toBeDisabled();

  const press = (type: string, pointerId = 1) =>
    proceed.element().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId }));

  for (const wait of [400, 400, 400]) {
    await vi.advanceTimersByTimeAsync(wait);
    press("pointerdown");
    press("pointerup");
  }

  // A press that lasts doesn't end on a button that counts by then.
  press("pointerdown");
  await vi.advanceTimersByTimeAsync(2000);
  await expect.element(proceed, { interval: 0 }).toBeDisabled();

  // Nor while a second finger still rests there after the first one left.
  press("pointerdown", 2);
  press("pointerup");
  await vi.advanceTimersByTimeAsync(2000);
  await expect.element(proceed, { interval: 0 }).toBeDisabled();
  press("pointerup", 2);

  await vi.advanceTimersByTimeAsync(499);
  await expect.element(proceed, { interval: 0 }).toBeDisabled();
  await vi.advanceTimersByTimeAsync(1);
  await expect.element(proceed, { interval: 0 }).toBeEnabled();

  await proceed.click();
  await expect.poll(() => answers).toEqual(["proceed"]);
});

it("takes no answer from the Enter key that opened it, and leaves the focus on the question", async () => {
  const answers: Array<Answer> = [];
  await using view = await render(<Delete answers={answers} />);
  const ask = view.getByRole("button", { name: "Hausaufgabe löschen" });

  await expect.element(ask).toBeVisible();

  using _ = fakeTimers();
  ask.element().focus();
  await userEvent.keyboard("{Enter>}");
  const proceed = page.getByRole("button", { name: "Löschen", exact: true });
  await expect.element(proceed, { interval: 0 }).toBeVisible();
  const focused = document.activeElement;

  expect(focused?.textContent).toBe("Hausaufgabe löschen?");

  // The key repeats while it is held, also once the answer counts.
  await userEvent.keyboard("{Enter>}{Enter>}");
  await vi.advanceTimersByTimeAsync(600);
  await expect.element(proceed, { interval: 0 }).toBeEnabled();
  await userEvent.keyboard("{Enter>}{Enter>}{/Enter}");

  expect(document.activeElement).toBe(focused);
  expect(answers).toEqual([]);
});

it("lets a harmless question go on at once", async () => {
  await using view = await render(<Delete answers={[]} harmless />);
  const ask = view.getByRole("button", { name: "Hausaufgabe löschen" });

  await expect.element(ask).toBeVisible();

  using _ = fakeTimers();
  open(ask);

  await expect
    .element(page.getByRole("button", { name: "Löschen", exact: true }), { interval: 0 })
    .toBeEnabled();
});

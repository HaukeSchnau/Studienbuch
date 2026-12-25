import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import { HoldButton } from "@stu/ui/HoldButton";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { View } from "react-native";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../infra/testing/fake-timers.ts";
import { reduceMotion } from "../infra/testing/reduce-motion.ts";
import { render } from "../infra/testing/render.tsx";

// @stu/ui has no browser runner, so its HoldButton is tested here. It deletes the account, so what
// matters is everything that must not count as holding.

const label = "Zum Löschen halten";

const offline = Atom.make(false);

/** Something of the app's own opened over the page, such as the print sheet. */
const covered = Atom.make(false);

/** The button as "Konto löschen" has it, which goes when the connection does. */
function Page({
  said,
  answer,
  onlyAsks,
}: {
  readonly said: Array<string>;
  readonly answer: () => Promise<void>;
  readonly onlyAsks: boolean;
}) {
  const isCovered = useAtomValue(covered);

  return (
    <View>
      {useAtomValue(offline) ? null : (
        <HoldButton
          label={label}
          holdingLabel="Weiter halten …"
          hint="Tipp kurz."
          busy={false}
          onlyAsks={onlyAsks || isCovered}
          onTake={() => said.push("taken")}
          onHeld={() => said.push("held")}
          onAsk={() => {
            said.push("asked");

            return answer();
          }}
        />
      )}
      <Button label="Daneben" onPress={() => said.push("beside")} />
    </View>
  );
}

const answered = () => Promise.resolve();

/** The question stays open. */
const open = () => new Promise<void>(() => undefined);

/** Shows the button and holds the clock. */
const show = async (answer = answered, onlyAsks = false) => {
  const registry = AtomRegistry.make();
  const said: Array<string> = [];

  const view = await render(
    <RegistryContext.Provider value={registry}>
      <Page said={said} answer={answer} onlyAsks={onlyAsks} />
    </RegistryContext.Provider>,
  );

  const button = view.getByRole("button", { name: label });

  await expect.element(button).toBeVisible();

  const clock = fakeTimers();

  const bar = () =>
    button.element().querySelector('[style*="scaleX"]')?.getBoundingClientRect().width ?? 0;

  return {
    said,
    button,
    view,
    /** How wide the bar is. */
    bar,
    lose: () => registry.set(offline, true),
    cover: () => registry.set(covered, true),
    /**
     * Puts the finger down and waits until the bar grows, so that what ends it has something to end.
     * Answers `until`, which moves the clock to so many ms after that, because every wait moves it too.
     */
    hold: async () => {
      const frames = vi.spyOn(globalThis, "requestAnimationFrame");

      await userEvent.pointer({ keys: "[MouseLeft>]", target: button });
      await vi.waitFor(() => expect(frames).toHaveBeenCalled());
      frames.mockRestore();
      const start = clockNow();

      vi.advanceTimersByTime(20);
      await expect.poll(bar).toBeGreaterThan(0);

      return (ms: number) => vi.advanceTimersByTime(Math.max(0, start + ms - clockNow()));
    },
    up: () => userEvent.pointer({ keys: "[/MouseLeft]" }),
    [Symbol.asyncDispose]: async () => {
      clock[Symbol.dispose]();
      await view[Symbol.asyncDispose]();
    },
  };
};

/** The held clock's time, which every wait moves. */
const clockNow = () => Number(vi.getMockedSystemTime());

/** Longer than it has to be held. */
const long = () => vi.advanceTimersByTime(5000);

it("acts once when it is held to the end, and its release asks nothing", async () => {
  await using page = await show();

  const until = await page.hold();
  until(1000);
  expect(page.said).toEqual(["taken"]);

  long();
  expect(page.said).toEqual(["taken", "held"]);

  await page.up();
  long();
  expect(page.said).toEqual(["taken", "held"]);
});

it("asks when it is let go early", async () => {
  await using page = await show();

  const until = await page.hold();
  until(1000);
  await page.up();
  long();

  expect(page.said).toEqual(["taken", "asked"]);
});

it("does nothing when the finger slides off", async () => {
  await using page = await show();

  await page.hold();
  await userEvent.pointer({ target: page.view.getByRole("button", { name: "Daneben" }) });
  long();
  await page.up();
  long();

  expect(page.said).toEqual(["taken"]);
});

it.each([
  {
    case: "an alert or another window in front",
    end: () => globalThis.dispatchEvent(new Event("blur")),
  },
  {
    case: "the app going to the background",
    end: () => document.dispatchEvent(new Event("visibilitychange")),
  },
  {
    case: "a scroll that takes the finger",
    end: (button: Element) =>
      button.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, isPrimary: true })),
  },
  {
    case: "a second finger beside the button",
    end: () =>
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 9 })),
  },
  {
    case: "a release the page didn't hear",
    end: (button: Element) =>
      button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 0 })),
  },
])("$case ends the hold", async ({ end }) => {
  await using page = await show();

  await page.hold();
  end(page.button.element());
  long();

  expect(page.said).toEqual(["taken"]);
  await page.up();
});

it("does nothing once the button is gone, as when the connection is lost", async () => {
  await using page = await show();

  await page.hold();
  page.lose();
  await expect.element(page.button).not.toBeInTheDocument();
  long();

  expect(page.said).toEqual(["taken"]);
  await userEvent.pointer({
    keys: "[/MouseLeft]",
    target: page.view.getByRole("button", { name: "Daneben" }),
  });
});

it("ends the hold when something of the app's own comes over the button", async () => {
  await using page = await show();

  await page.hold();
  page.cover();
  await expect.poll(page.bar, { interval: 0 }).toBeGreaterThan(0);
  await vi.advanceTimersByTimeAsync(5000);
  expect(page.said).toEqual(["taken"]);

  await page.up();
  expect(page.said).toEqual(["taken", "asked"]);
});

it.each([
  { key: "Enter", down: "{Enter>}", up: "{/Enter}" },
  { key: "Space", down: "[Space>]", up: "[/Space]" },
])("a held $key asks and never acts", async ({ down, up }) => {
  await using page = await show(open);

  page.button.element().focus();
  await userEvent.keyboard(down);
  long();
  await userEvent.keyboard(up);
  long();

  expect(page.said).toEqual(["asked"]);
});

it("asks when it is pressed without a finger, as by a screen reader or the voice", async () => {
  await using page = await show();

  page.button.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  long();

  expect(page.said).toEqual(["asked"]);
});

it("only asks with a screen reader on, however long the finger rests", async () => {
  await using page = await show(answered, true);

  await userEvent.pointer({ keys: "[MouseLeft>]", target: page.button });
  long();
  expect(page.said).toEqual([]);

  await page.up();
  expect(page.said).toEqual(["asked"]);
});

// A laptop with a touchscreen: the mouse's release must not count for the finger that slides off.
it("asks nothing when a finger slides off after a click", async () => {
  await using page = await show();

  await userEvent.click(page.button);
  await expect.poll(() => page.said).toEqual(["taken", "asked"]);

  const button = page.button.element();
  const touch = { bubbles: true, isPrimary: true, pointerId: 5, pointerType: "touch" };

  button.dispatchEvent(new PointerEvent("pointerdown", touch));
  button.dispatchEvent(new PointerEvent("pointerout", { ...touch, relatedTarget: document.body }));
  button.dispatchEvent(new Event("touchend", { bubbles: true, cancelable: true }));
  long();

  expect(page.said).toEqual(["taken", "asked", "taken"]);
});

it("can't be held while the question is open", async () => {
  await using page = await show(open);

  await page.hold();
  await page.up();
  await userEvent.pointer({ keys: "[MouseLeft>]", target: page.button });
  long();
  await page.up();

  expect(page.said).toEqual(["taken", "asked"]);
});

it("fills in steps with reduced motion, says to go on, and keeps its name", async () => {
  await using _ = await reduceMotion();
  await using page = await show();

  await page.hold();
  const { width } = page.button.element().getBoundingClientRect();
  await expect.element(page.view.getByText("Weiter halten …")).toBeVisible();
  await expect.element(page.button).toBeVisible();
  expect((page.bar() / width) * 8).toBeCloseTo(1, 1);

  await page.up();
  await expect.element(page.view.getByText(label)).toBeVisible();
  expect(page.bar()).toBe(0);
});

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import { HoldButton } from "@stu/ui/HoldButton";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { View } from "react-native";
import { userEvent } from "vite-plus/test/browser";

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
          waits={isCovered}
          onlyAsks={onlyAsks}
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

/**
 * The time and the frames a hold counts, which move only by `advance`. Vitest's own fake timers also
 * move while it waits for the browser, so on a busy machine a hold ran to its end by itself.
 */
const heldClock = () => {
  let time = 0;
  let id = 0;
  const waiting = new Map<number, FrameRequestCallback>();

  const mocks = [
    vi.spyOn(performance, "now").mockImplementation(() => time),
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((frame) => {
      id += 1;
      waiting.set(id, frame);

      return id;
    }),
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((each) => {
      waiting.delete(Number(each));
    }),
  ];

  return {
    /** Whether something waits for the next frame, as a hold under way does. */
    runs: () => waiting.size > 0,
    advance: (ms: number) => {
      for (let left = ms; left > 0; left -= 16) {
        const due = [...waiting.values()];

        time += 16;
        waiting.clear();

        for (const frame of due) frame(time);
      }
    },
    [Symbol.dispose]: () => {
      for (const mock of mocks) mock.mockRestore();
    },
  };
};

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

  const clock = heldClock();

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
    advance: clock.advance,
    runs: clock.runs,
    /** Longer than it has to be held. */
    long: () => clock.advance(5000),
    /** Puts the finger down and waits until the bar grows, so that what ends it has something to end. */
    hold: async () => {
      await userEvent.pointer({ keys: "[MouseLeft>]", target: button });
      await expect.poll(clock.runs).toBe(true);
      clock.advance(240);
      await expect.poll(bar).toBeGreaterThan(0);
    },
    up: () => userEvent.pointer({ keys: "[/MouseLeft]" }),
    [Symbol.asyncDispose]: async () => {
      clock[Symbol.dispose]();
      await view[Symbol.asyncDispose]();
    },
  };
};

it("acts once when it is held to the end, and its release asks nothing", async () => {
  await using page = await show();

  await page.hold();
  page.advance(1000);
  expect(page.said).toEqual(["taken"]);

  page.long();
  expect(page.said).toEqual(["taken", "held"]);

  await page.up();
  page.long();
  expect(page.said).toEqual(["taken", "held"]);
});

it("asks when it is let go early", async () => {
  await using page = await show();

  await page.hold();
  page.advance(1000);
  await page.up();
  page.long();

  expect(page.said).toEqual(["taken", "asked"]);
});

it("does nothing when the finger slides off", async () => {
  await using page = await show();

  await page.hold();
  await userEvent.pointer({ target: page.view.getByRole("button", { name: "Daneben" }) });
  page.long();
  await page.up();
  page.long();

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
    case: "a finger beside it whose moves the browser still sends to the button",
    end: (button: Element) => {
      const { left, bottom } = button.getBoundingClientRect();

      button.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          buttons: 1,
          clientX: left + 20,
          clientY: bottom + 40,
        }),
      );
    },
  },
  {
    case: "another mouse button, whose hold would outlast the first one's",
    end: (button: Element) => {
      const { left, top } = button.getBoundingClientRect();

      button.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          buttons: 2,
          clientX: left + 20,
          clientY: top + 20,
        }),
      );
    },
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
  page.long();

  expect(page.said).toEqual(["taken"]);
  await page.up();
});

it("does nothing once the button is gone, as when the connection is lost", async () => {
  await using page = await show();

  await page.hold();
  page.lose();
  await expect.element(page.button).not.toBeInTheDocument();
  page.long();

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

  // It runs back as soon as the button knows.
  await expect
    .poll(() => {
      page.advance(48);

      return page.bar();
    })
    .toBe(0);
  page.long();
  expect(page.said).toEqual(["taken"]);

  await page.up();
  expect(page.said).toEqual(["taken"]);
});

it.each([
  { key: "Enter", down: "{Enter>}", up: "{/Enter}" },
  { key: "Space", down: "[Space>]", up: "[/Space]" },
])("a held $key asks and never acts", async ({ down, up }) => {
  await using page = await show(open);

  page.button.element().focus();
  await userEvent.keyboard(down);
  page.long();
  await userEvent.keyboard(up);
  page.long();

  expect(page.said).toEqual(["asked"]);
});

it("asks when it is pressed without a finger, as by a screen reader or the voice", async () => {
  await using page = await show();

  page.button.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  page.long();

  expect(page.said).toEqual(["asked"]);
});

it("only asks with a screen reader on, however long the finger rests", async () => {
  await using page = await show(answered, true);

  await userEvent.pointer({ keys: "[MouseLeft>]", target: page.button });
  page.long();
  expect(page.said).toEqual([]);

  await page.up();
  expect(page.said).toEqual(["asked"]);
});

/** A finger's events on `button`, as the browser sends them. `off` slides away before it lifts. */
const finger = (button: Element, isPrimary = true) => {
  const pointer = (type: string, more: PointerEventInit = {}) =>
    button.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        isPrimary,
        pointerId: 5,
        pointerType: "touch",
        ...more,
      }),
    );

  const leave = () => pointer("pointerout", { relatedTarget: document.body });

  const end = () =>
    button.dispatchEvent(new Event("touchend", { bubbles: true, cancelable: true }));

  return {
    down: () => pointer("pointerdown"),
    lift: async () => {
      pointer("pointerup");
      leave();
      // The browser may send the touch's end in a task of its own, and this takes a few.
      await userEvent.keyboard("{Shift}");
      end();
    },
    off: () => {
      leave();
      end();
    },
  };
};

// The app cancels the click after a touch, so the touch has to ask by itself.
it.each([
  { case: "a tap", said: ["taken", "asked"] },
  { case: "a tap beside a palm that rests on the screen", isPrimary: false, said: ["asked"] },
  { case: "a tap while the button only asks", onlyAsks: true, said: ["asked"] },
  { case: "a whole hold", held: true, said: ["taken", "held"] },
])("$case with a finger: $said", async ({ isPrimary, onlyAsks, held, said }) => {
  await using page = await show(answered, onlyAsks);
  const touch = finger(page.button.element(), isPrimary);

  touch.down();

  if (held === true) {
    await expect.poll(page.runs).toBe(true);
    page.long();
  }

  await touch.lift();
  page.long();

  expect(page.said).toEqual(said);
});

// A laptop with a touchscreen: the mouse's release must not count for the finger that slides off.
it("asks nothing when a finger slides off after a click", async () => {
  await using page = await show();

  await userEvent.click(page.button);
  await expect.poll(() => page.said).toEqual(["taken", "asked"]);

  const touch = finger(page.button.element());

  touch.down();
  touch.off();
  page.long();

  expect(page.said).toEqual(["taken", "asked", "taken"]);
});

it("can't be held while the question is open", async () => {
  await using page = await show(open);

  await page.hold();
  await page.up();
  await userEvent.pointer({ keys: "[MouseLeft>]", target: page.button });
  page.long();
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

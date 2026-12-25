import { RegistryProvider, useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Text } from "@stu/ui/Text";
import * as Atom from "effect/reactivity/Atom";
import { ActivityIndicator, Switch } from "react-native";
import { page, userEvent } from "vite-plus/test/browser";

import { reduceMotion } from "../infra/testing/reduce-motion.ts";
import { render } from "../infra/testing/render.tsx";
import { Sheet } from "./Sheet.tsx";
import { useConfirm } from "./useConfirm.tsx";
import { WebStyles } from "./WebStyles.tsx";

// The accessibility statement (/barrierefreiheit) says that with reduced motion nothing in the app
// moves but the spinner. This holds react-native-web's own animations to it.

const lockOn = Atom.make(false);
const sheetOpen = Atom.make(false);

function Settings() {
  const [on, setOn] = useAtom(lockOn);
  const [sheet, setSheet] = useAtom(sheetOpen);
  const confirm = useConfirm();
  const question = { title: "Abmelden?", paragraphs: ["Bis bald"], proceed: "Trotzdem abmelden" };

  return (
    <>
      <WebStyles />
      <ActivityIndicator />
      <Switch aria-label="App-Sperre" value={on} onValueChange={setOn} />
      <Text role="button" onPress={() => setSheet(true)}>
        Stunde
      </Text>
      <Text role="button" onPress={() => void confirm.ask(question)}>
        Abmelden
      </Text>
      {sheet ? (
        <Sheet label="Stunde" onClose={() => setSheet(false)}>
          <Text>Mathematik</Text>
          <Text role="button" onPress={() => setSheet(false)}>
            Schließen
          </Text>
        </Sheet>
      ) : null}
      {confirm.dialog}
    </>
  );
}

/** What moves for longer than no time, but the spinner, since the screen was drawn. */
function recordMotion() {
  const moved: Array<string> = [];
  const stop = new AbortController();

  const record = (event: Event) => {
    if (!(event.target instanceof Element)) return;

    const spins = event.target.closest('[role="progressbar"]') !== null;
    const { animationDuration, transitionDuration } = getComputedStyle(event.target);
    const length = event.type === "animationstart" ? animationDuration : transitionDuration;

    if (!spins && Number.parseFloat(length) > 0) moved.push(`${event.type} ${length}`);
  };

  document.addEventListener("animationstart", record, { signal: stop.signal });
  document.addEventListener("transitionrun", record, { signal: stop.signal });

  return { moved, [Symbol.dispose]: () => stop.abort() };
}

/**
 * The start of the fade of the dialog that says `text`, also one that lasts no time. Chromium's
 * compositor starts a fade frames after the dialog is visible, and never if it closes before that.
 */
const fadeOf = (text: string) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = new AbortController();

  const settle = ({ target }: Event) => {
    if (!(target instanceof Element) || !target.textContent.includes(text)) return;

    stop.abort();
    resolve();
  };

  document.addEventListener("animationstart", settle, { signal: stop.signal });

  return promise;
};

const pressEverything = async () => {
  const sheet = fadeOf("Mathematik");
  const dialog = fadeOf("Bis bald");

  await userEvent.click(page.getByRole("switch"));
  await userEvent.click(page.getByText("Stunde", { exact: true }));
  await sheet;
  await userEvent.click(page.getByText("Schließen"));
  await expect.element(page.getByText("Mathematik")).not.toBeInTheDocument();
  await userEvent.click(page.getByText("Abmelden", { exact: true }));
  await dialog;
};

it("nothing moves with reduced motion but the spinner", async () => {
  await using _less = await reduceMotion();

  await using view = await render(
    <RegistryProvider>
      <Settings />
    </RegistryProvider>,
  );

  using motion = recordMotion();

  await expect.element(view.getByRole("switch")).toBeInTheDocument();
  await pressEverything();

  expect(motion.moved).toEqual([]);

  const spinning = document.getAnimations().filter(({ playState }) => playState === "running");

  expect(spinning).toHaveLength(1);
});

it("sheets, dialogs and switches move without it", async () => {
  await using view = await render(
    <RegistryProvider>
      <Settings />
    </RegistryProvider>,
  );

  using motion = recordMotion();

  await expect.element(view.getByRole("switch")).toBeInTheDocument();
  await pressEverything();

  expect(motion.moved).toContainEqual(expect.stringContaining("animationstart"));
  expect(motion.moved).toContainEqual(expect.stringContaining("transitionrun"));
});

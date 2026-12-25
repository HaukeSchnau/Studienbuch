import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { View } from "react-native";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";

// @stu/ui has no browser runner, so its Button's presses on the web are tested here. A sign-in card
// that grows to its next step moves its buttons for 300 ms, and a student who presses at once, or
// the e2e run, lets go beside the button.

const grown = Atom.make(false);

/** A step's button under a sentence that appears above it, as the card moves it to re-centre. */
function Step({ presses }: { readonly presses: Array<string> }) {
  return (
    <View>
      {useAtomValue(grown) ? <Text style={{ height: 160 }}>Darüber</Text> : null}
      <Button label="Notfallkarte erstellen" block onPress={() => presses.push("pressed")} />
      <View style={{ height: 160 }} />
      <Text>Darunter</Text>
      <Button label="Fertig" onPress={() => presses.push("done")} />
    </View>
  );
}

// Where a press goes down on an element, measured from its top left corner.
const spot = { x: 20, y: 20 };

/**
 * `spot` of `element` in the test's frame. A release there skips the wait for an element, so it lets
 * go before react-native-web's 50 ms press delay.
 */
const inFrame = (element: Element) => {
  const box = element.getBoundingClientRect();

  return { x: box.left + spot.x, y: box.top + spot.y };
};

it.each([
  { case: "a still press", grows: false, release: "button", presses: 1 },
  {
    case: "a press whose button moved away",
    grows: true,
    release: "button",
    presses: 1,
  },
  { case: "a quick drag off the button", grows: false, release: "Darunter", presses: 0 },
])("$case presses $presses times", async ({ grows, release, presses }) => {
  const registry = AtomRegistry.make();
  const pressed: Array<string> = [];

  await using view = await render(
    <RegistryContext.Provider value={registry}>
      <Step presses={pressed} />
    </RegistryContext.Provider>,
  );

  const button = view.getByRole("button", { name: "Notfallkarte erstellen" });
  const target = release === "button" ? button : view.getByText(release);

  await expect.element(target).toBeVisible();

  const down = { keys: "[MouseLeft>]", target: button, coords: spot };
  // Measured before anything moves, so a release at the press's spot stays there.
  const up = { keys: "[/MouseLeft]", coords: inFrame(target.element()) };

  if (grows) {
    await userEvent.pointer(down);
    registry.set(grown, true);
    await expect.element(view.getByText("Darüber")).toBeVisible();
    await userEvent.pointer(up);
  } else {
    await userEvent.pointer([down, up]);
  }

  // A press that lost its click comes a task after the release, so before the next press.
  await userEvent.click(view.getByRole("button", { name: "Fertig" }));

  await expect
    .poll(() => pressed)
    .toEqual([...Array.from({ length: presses }, () => "pressed"), "done"]);
});

const closed = Atom.make(false);

/** A sheet's "Speichern", which goes with the sheet. */
function Closing({ presses }: { readonly presses: Array<string> }) {
  return (
    <View>
      {useAtomValue(closed) ? null : (
        <Button label="Speichern" onPress={() => presses.push("saved")} />
      )}
      <Button label="Fertig" onPress={() => presses.push("done")} />
    </View>
  );
}

// A second press on "Speichern" while its sheet closes: the button goes before the browser's click.
it("a press whose button is gone before its click doesn't press", async () => {
  const registry = AtomRegistry.make();
  const pressed: Array<string> = [];

  await using view = await render(
    <RegistryContext.Provider value={registry}>
      <Closing presses={pressed} />
    </RegistryContext.Provider>,
  );

  const save = view.getByRole("button", { name: "Speichern" });
  await expect.element(save).toBeVisible();

  window.addEventListener("mouseup", () => registry.set(closed, true), { once: true });
  await userEvent.click(save);
  await expect.element(save).not.toBeInTheDocument();

  await userEvent.click(view.getByRole("button", { name: "Fertig" }));
  await expect.poll(() => pressed).toEqual(["done"]);
});

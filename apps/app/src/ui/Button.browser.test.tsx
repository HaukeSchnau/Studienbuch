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
    </View>
  );
}

// Both ends of a press at one spot of the element named, measured from its top left corner.
const spot = { x: 20, y: 20 };

it.each([
  { case: "a still press", grows: false, release: "Notfallkarte erstellen", presses: 1 },
  { case: "a press whose button moved away", grows: true, release: "Darüber", presses: 1 },
  { case: "a pointer dragged off the button", grows: false, release: "Darunter", presses: 0 },
])("$case presses $presses times", async ({ grows, release, presses }) => {
  const registry = AtomRegistry.make();
  const pressed: Array<string> = [];

  await using view = await render(
    <RegistryContext.Provider value={registry}>
      <Step presses={pressed} />
    </RegistryContext.Provider>,
  );

  await userEvent.pointer({
    keys: "[MouseLeft>]",
    target: view.getByRole("button", { name: "Notfallkarte erstellen" }),
    coords: spot,
  });

  if (grows) registry.set(grown, true);

  await userEvent.pointer({ keys: "[/MouseLeft]", target: view.getByText(release), coords: spot });

  expect(pressed.length).toBe(presses);
});

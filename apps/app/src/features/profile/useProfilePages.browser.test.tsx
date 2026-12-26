import { useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import * as Atom from "effect/reactivity/Atom";
import { Text } from "react-native";
import { page } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { TwoPages } from "../../ui/TwoPages.tsx";
import { useProfilePages } from "./useProfilePages.ts";

const written = Atom.make(false);

/** Shows a new card first, as "Entfernen" does on the address page, and then what became of it. */
function Address() {
  const [card, setCard] = useAtom(written);

  OnSecondPage.useWhole(card);

  return (
    <HeroScreen title={card ? "Karte" : "Adresse"} back="/">
      <Button label={card ? "Fertig" : "Entfernen"} onPress={() => setCard(!card)} />
    </HeroScreen>
  );
}

function Profile() {
  const { arrangement, whole, touch, standing, round, row } = useProfilePages();

  return (
    <TwoPages
      arrangement={arrangement}
      whole={whole}
      onTouch={touch}
      first={<Button label="Zur Adresse" onPress={row("adresse").onPress} />}
      second={
        <OnSecondPage.Provider value={standing}>
          <Address key={round} />
        </OnSecondPage.Provider>
      }
    />
  );
}

it("back from a page that a card kept on a closed phone is the list", async () => {
  const { innerWidth, innerHeight } = window;

  await using _window = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };

  await page.viewport(852, 883);

  await using view = await render(<Profile />, {
    routes: { "e-mail-adresse": () => <Text>Noch einmal die Adresse</Text> },
  });

  const list = view.getByRole("button", { name: "Zur Adresse" });

  await list.click();
  await view.getByRole("button", { name: "Entfernen" }).click();
  await expect.element(view.getByRole("heading", { name: "Karte" })).toBeVisible();
  await page.viewport(466, 678);
  await view.getByRole("button", { name: "Fertig" }).click();
  await expect.element(view.getByRole("heading", { name: "Adresse" })).toBeVisible();

  await view.getByRole("button", { name: "Zurück" }).click();
  await expect.element(list).toBeVisible();
  await expect.element(view.getByText("Noch einmal die Adresse")).not.toBeInTheDocument();
});

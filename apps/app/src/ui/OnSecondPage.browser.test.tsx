import { useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import * as Atom from "effect/reactivity/Atom";
import { useRouter } from "expo-router";
import { Text } from "react-native";
import { page } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";
import { HeroScreen } from "./HeroScreen.tsx";
import { OnSecondPage } from "./OnSecondPage.ts";
import { TwoPages, usePages } from "./TwoPages.tsx";
import { useLeadsBeside } from "./useSecond.ts";

const folded = [466, 678] as const;
const open = [852, 883] as const;

/** The test's window, which gets its size back once the test ends. */
const resizable = () => {
  const { innerWidth, innerHeight } = window;

  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

const written = Atom.make(false);

/** A page of its own that shows a new card, as "Geräte und Schlüssel" does. */
function Keys() {
  const [card, setCard] = useAtom(written);

  OnSecondPage.useWhole(card);

  return card ? (
    <HeroScreen title="Karte" back="/">
      <Button label="Fertig" onPress={() => setCard(false)} />
    </HeroScreen>
  ) : (
    <HeroScreen title="Schlüssel" back="/">
      <Button label="Neue Karte" onPress={() => setCard(true)} />
    </HeroScreen>
  );
}

function Profile() {
  const arrangement = usePages();
  const { held, takeWhole, release } = OnSecondPage.useHeld("keys", arrangement !== "One");
  const whole = held !== undefined;

  return (
    <TwoPages
      arrangement={arrangement}
      whole={whole}
      onTouch={() => undefined}
      first={<Text>Die Liste</Text>}
      second={
        <OnSecondPage.Provider
          value={{
            arrangement,
            sheet: true,
            focuses: undefined,
            whole,
            takeWhole,
            leave: release,
          }}
        >
          <Keys />
        </OnSecondPage.Provider>
      }
    />
  );
}

it("a page beside a list has no way back, and a new card takes the list's place, over a fold too", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await render(<Profile />);
  const list = view.getByText("Die Liste");

  await expect.element(view.getByRole("heading", { name: "Schlüssel", level: 2 })).toBeVisible();
  await expect.element(list).toBeVisible();
  await expect.element(view.getByRole("button", { name: "Zurück" })).not.toBeInTheDocument();

  await view.getByRole("button", { name: "Neue Karte" }).click();
  await expect.element(view.getByRole("heading", { name: "Karte" })).toBeVisible();
  await expect.element(list).not.toBeVisible();

  await page.viewport(...folded);
  await expect.element(view.getByRole("heading", { name: "Karte" })).toBeVisible();
  await expect.element(list).not.toBeVisible();

  await page.viewport(...open);
  await view.getByRole("button", { name: "Fertig" }).click();
  await expect.element(view.getByRole("heading", { name: "Schlüssel", level: 2 })).toBeVisible();
  await expect.element(list).toBeVisible();
});

/** "Schlüssel" on its own address, as a phone opens it. */
function OwnKeys() {
  const router = useRouter();
  const stay = useLeadsBeside(true, () => router.dismissTo("/"));

  return (
    <OnSecondPage.Own value={stay}>
      <Keys />
    </OnSecondPage.Own>
  );
}

function Way() {
  const router = useRouter();

  return <Button label="Zu den Schlüsseln" onPress={() => router.push("/schluessel")} />;
}

it("what follows the card goes on where a phone closed, until the student leaves", async () => {
  await using _window = resizable();

  await page.viewport(...open);
  await using view = await render(<Profile />);
  const list = view.getByText("Die Liste");

  await view.getByRole("button", { name: "Neue Karte" }).click();
  await page.viewport(...folded);
  await view.getByRole("button", { name: "Fertig" }).click();
  await expect.element(view.getByRole("heading", { name: "Schlüssel" })).toBeVisible();
  await expect.element(list).not.toBeVisible();

  await view.getByRole("button", { name: "Zurück" }).click();
  await expect.element(list).toBeVisible();
  await expect.element(view.getByRole("heading", { name: "Schlüssel" })).not.toBeInTheDocument();
});

it("a phone that opens leads to the list, but not away from a new card", async () => {
  await using _window = resizable();

  await page.viewport(...folded);
  await using view = await render(<Way />, { routes: { schluessel: OwnKeys } });
  const way = view.getByRole("button", { name: "Zu den Schlüsseln" });
  const card = view.getByRole("heading", { name: "Karte" });

  await way.click();
  await expect.element(view.getByRole("heading", { name: "Schlüssel" })).toBeVisible();
  await page.viewport(...open);
  await expect.element(way).toBeVisible();

  await page.viewport(...folded);
  await way.click();
  await view.getByRole("button", { name: "Neue Karte" }).click();
  await expect.element(card).toBeVisible();
  await page.viewport(...open);
  await expect.element(way).not.toBeInTheDocument();
  await expect.element(card).toBeVisible();

  await view.getByRole("button", { name: "Fertig" }).click();
  await expect.element(view.getByRole("heading", { name: "Schlüssel" })).toBeVisible();
});

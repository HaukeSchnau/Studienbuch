import { expect, it } from "@effect/vitest";
import { router, Stack } from "expo-router";
import { Text } from "react-native";

import { render } from "../infra/testing/render.tsx";
import { useWhileShown } from "./useWhileShown.ts";

// "Kurz bestätigen" on a slow connection answered after the student had gone back, and the page made
// a Notfallkarte nobody saw.
it("nothing follows a step that ends after the student left its page", async () => {
  const followed: Array<string> = [];
  const answers: Array<() => void> = [];

  function Page() {
    const whileShown = useWhileShown();

    return (
      <button type="button" onClick={() => answers.push(whileShown(() => followed.push("next")))}>
        Bestätigen
      </button>
    );
  }

  const view = await render(<Page />);
  await view.getByRole("button", { name: "Bestätigen" }).click();
  await expect.poll(() => answers.length).toBe(1);
  answers[0]?.();
  expect(followed).toEqual(["next"]);

  await view[Symbol.asyncDispose]();
  answers[0]?.();
  expect(followed).toEqual(["next"]);
});

it("nothing follows behind another page, and it does again once the student is back", async () => {
  const followed: Array<string> = [];
  const answers: Array<() => void> = [];

  function Page() {
    const whileShown = useWhileShown();

    answers.push(whileShown(() => followed.push("next")));

    return <Text>Konto löschen</Text>;
  }

  await using view = await render(<Page />, {
    routes: {
      _layout: () => <Stack screenOptions={{ headerShown: false }} />,
      noten: () => <Text>Noten</Text>,
    },
  });

  await expect.element(view.getByText("Konto löschen")).toBeVisible();
  router.push("/noten");
  await expect.element(view.getByText("Noten")).toBeVisible();
  answers.at(-1)?.();
  expect(followed).toEqual([]);

  router.back();
  await expect.element(view.getByText("Konto löschen")).toBeVisible();
  answers.at(-1)?.();
  expect(followed).toEqual(["next"]);
});

import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { SignInScreen } from "../account/SignInScreen.tsx";
import { AppLockState } from "../app-lock/AppLockState.ts";

// Rewriting the text puts the caret at its end, so a character added in the middle would go astray.
it("what is typed or pasted in the middle of the Notfallkarte's code stays there", async () => {
  const registry = AtomRegistry.make();

  await using view = await render(
    <RegistryContext.Provider value={registry}>
      <SignInScreen start="card" />
    </RegistryContext.Provider>,
  );

  const field = view.getByRole("textbox", { name: "Code von deiner Notfallkarte" });

  await field.click();
  await userEvent.keyboard("7K4MQX2P9VHD");
  await expect.element(field).toHaveValue("7K4M QX2P 9VHD");

  // Behind the first group and its blank.
  await userEvent.keyboard("{Home}{ArrowRight>5/}AB");
  await expect.element(field).toHaveValue("7K4M ABQX 2P9V HD");

  // A paste announces no key. The next key goes behind it.
  document.execCommand("insertText", false, "1-2");
  await expect.element(field).toHaveValue("7K4M AB12 QX2P 9VHD");
  await userEvent.keyboard("C");
  await expect.element(field).toHaveValue("7K4M AB12 CQX2 P9VH\nD");
});

// A browser has no app lock, so only the code on screen covers here.
it("a Notfallkarte's code on screen covers the app switcher's picture until it is gone", async () => {
  const registry = AtomRegistry.make();
  const covered = () => registry.get(AppLockState.covered);

  registry.mount(AppLockState.covered);

  await using view = await render(
    <RegistryContext.Provider value={registry}>
      <SignInScreen start="card" />
    </RegistryContext.Provider>,
  );

  await expect
    .element(view.getByRole("textbox", { name: "Code von deiner Notfallkarte" }))
    .toBeVisible();
  await expect.poll(covered).toEqual(Option.some(true));

  await view.getByRole("radio", { name: "E-Mail" }).click();
  await expect.poll(covered).toEqual(Option.some(false));
});

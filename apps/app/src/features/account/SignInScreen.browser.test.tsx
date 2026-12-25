import { RegistryContext } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../../infra/testing/render.tsx";
import { SignInScreen } from "./SignInScreen.tsx";

// The ways to sign in wait for this answer, so without a limit the student would see only the title.
it("a browser that never says whether it has a passkey still lets the student sign in", async () => {
  using asked = vi
    .spyOn(PublicKeyCredential, "isUserVerifyingPlatformAuthenticatorAvailable")
    .mockReturnValue(new Promise(() => {}));

  await using view = await render(
    <RegistryContext.Provider value={AtomRegistry.make()}>
      <SignInScreen />
    </RegistryContext.Provider>,
  );

  await expect
    .element(view.getByRole("textbox", { name: "E-Mail-Adresse" }), { timeout: 5000 })
    .toBeVisible();
  expect(asked).toHaveBeenCalled();
});

import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { AuthApi } from "../../infra/auth/AuthApi.ts";
import { render } from "../../infra/testing/render.tsx";
import { ConfirmSignIn } from "./ConfirmSignIn.tsx";
import { KeysState } from "./KeysState.ts";

const byPasskey = "Mit Passkey bestätigen";
const byPassword = "Mit Passwort bestätigen";
const byCard = "Mit Notfallkarte bestätigen";

/** Shows "Kurz bestätigen" to an account that signs in with `ways`, which must offer `expected`. */
const offers = async (ways: AuthApi.WaysIn, expected: ReadonlyArray<string>) => {
  const accountId = JSON.stringify(ways);

  const registry = AtomRegistry.make({
    initialValues: [[KeysState.waysIn(accountId), AsyncResult.success(ways)]],
  });

  // Nothing holds the value until the card renders, and the registry drops what nothing holds.
  registry.mount(KeysState.waysIn(accountId));

  await using view = await render(
    <RegistryContext value={registry}>
      <ConfirmSignIn
        accountId={accountId}
        purpose="signs-in"
        why="Bestätige kurz."
        onConfirmed={() => undefined}
      />
    </RegistryContext>,
  );

  const offered = () =>
    view
      .getByRole("button", { name: / bestätigen$/ })
      .elements()
      .map((button) => button.textContent);

  await expect.poll(offered).toEqual(expected);
  registry.dispose();
};

// An address added later hid the card here, so a student who had only the card at hand was locked
// out of every step that needs a fresh sign-in.
it("offers the Notfallkarte whenever it signs in, also beside a password", async () => {
  await offers({ passkey: false, password: true, card: true }, [byPassword, byCard]);
  await offers({ passkey: true, password: true, card: true }, [byPasskey, byPassword, byCard]);
  await offers({ passkey: false, password: false, card: true }, [byCard]);
  await offers({ passkey: true, password: true, card: false }, [byPasskey, byPassword]);
});

import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../../infra/testing/render.tsx";
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { UnlockScreen } from "./UnlockScreen.tsx";

const accountId = "lena";

const signedIn = AsyncResult.success(
  Option.some({ accountId, token: Option.none(), demo: false, publicComputer: false }),
);

// Told that the card is another account's, a student would throw away a slip that can still count.
it.each([
  { reason: "no-match", says: /passt nicht zu deinem Konto/u, times: 0 },
  { reason: "passkey-no-match", says: /Dein Passkey kann dein Notizbuch/u, times: 1 },
] as const)("a locked notebook after a sign-in with $reason", async ({ reason, says, times }) => {
  const registry = AtomRegistry.make({
    initialValues: [
      [AccountState.current, signedIn, { skipInitialRun: true }],
      [KeysState.runtime(accountId).layer, Layer.effectDiscard(Effect.never)],
      [
        KeysState.status(accountId),
        AsyncResult.success(NotebookKeys.Status.Locked({ opens: Option.none() })),
        { skipInitialRun: true },
      ],
      [KeysState.signInProblem, Option.some(reason)],
    ],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <UnlockScreen />
    </RegistryContext>,
  );

  await expect.element(view.getByText("Mit Notfallkarte")).toBeVisible();
  expect(view.getByText(says).elements()).toHaveLength(times);
});

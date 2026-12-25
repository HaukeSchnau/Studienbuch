import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../../infra/testing/render.tsx";
import { UnheardCard } from "./KeysScreen.tsx";
import { KeysState } from "./KeysState.ts";

// The new code told the student to keep older ones until it is confirmed. Without a connection
// their press confirms nothing yet, and the old card still opens the notebook.
it("a card confirmed without a connection says that it isn't confirmed yet", async () => {
  const registry = AtomRegistry.make({
    initialValues: [[KeysState.cardProblem, Option.some("offline" as const)]],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <UnheardCard accountId="lena" replaces onConfirmed={Option.none()} />
    </RegistryContext>,
  );

  await expect
    .element(view.getByText(/ist noch nicht bestätigt\..*Bis dahin gilt auch deine alte noch\.$/u))
    .toBeInTheDocument();
  registry.dispose();
});

// The card opens nothing on a device whose notebook is locked, and no connection changes that.
it("a card that waits on a locked device says to unlock first", async () => {
  const registry = AtomRegistry.make({
    initialValues: [[KeysState.cardProblem, Option.some("no-match" as const)]],
  });

  await using view = await render(
    <RegistryContext value={registry}>
      <UnheardCard accountId="lena" replaces={false} onConfirmed={Option.none()} />
    </RegistryContext>,
  );

  await expect
    .element(view.getByText(/ist noch nicht bestätigt\. Entsperre zuerst dein Notizbuch\.$/u))
    .toBeInTheDocument();
  registry.dispose();
});

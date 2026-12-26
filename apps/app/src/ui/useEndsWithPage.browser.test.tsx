import { RegistryContext, useAtom } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../infra/testing/render.tsx";
import { useEndsWithPage } from "./useEndsWithPage.ts";

const seen: Array<string> = [];

const step = Atom.fn<void>()(() =>
  Effect.never.pipe(
    Effect.onInterrupt(() => Effect.sync(() => void seen.push("ended"))),
    Effect.tap(() => Effect.sync(() => void seen.push("done"))),
  ),
);

function Page() {
  const [, start] = useAtom(step, { mode: "promiseExit" });
  useEndsWithPage(step);

  return (
    <button type="button" onClick={() => void start()}>
      Start
    </button>
  );
}

// An abandoned step made a card in place of the one the next page showed.
it("a step whose result its page waits for ends when the student leaves the page", async () => {
  const registry = AtomRegistry.make();

  const view = await render(
    <RegistryContext value={registry}>
      <Page />
    </RegistryContext>,
  );

  await view.getByRole("button", { name: "Start" }).click();
  await vi.waitFor(() => expect(registry.get(step).waiting).toBe(true));
  expect(seen).toEqual([]);

  await view[Symbol.asyncDispose]();
  await vi.waitFor(() => expect(seen).toEqual(["ended"]));
  registry.dispose();
});

import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { render } from "../../infra/testing/render.tsx";
import { CourseHistoryState } from "../course-history/CourseHistoryState.ts";
import { TermChangeState } from "../term-change/TermChangeState.ts";
import { Upkeep } from "./OnboardingGate.tsx";

// Whoever only glances at the app closes it before the rest of the upkeep, every time.
it("saves an unanswered Halbjahr's courses from the start on, before the rest of the upkeep", async () => {
  const registry = AtomRegistry.make();
  const runs = (atom: Atom.Atom<unknown>) => registry.getNodes().has(atom);

  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      <Upkeep accountId="upkeep" />
    </RegistryContext.Provider>,
  );

  await expect.poll(() => runs(TermChangeState.settle("upkeep")), { timeout: 1000 }).toBe(true);
  expect(runs(CourseHistoryState.keep("upkeep"))).toBe(false);
  await expect.poll(() => runs(CourseHistoryState.keep("upkeep")), { timeout: 5000 }).toBe(true);
});

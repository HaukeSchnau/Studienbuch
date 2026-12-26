import { expect, it } from "@effect/vitest";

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

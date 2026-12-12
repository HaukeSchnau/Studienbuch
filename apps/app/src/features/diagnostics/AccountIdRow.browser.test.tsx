import { expect, it } from "@effect/vitest";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../infra/testing/render.tsx";
import { AccountIdRow } from "./AccountIdRow.tsx";

// The browser's clipboard, which accepts the copy or refuses it as outside a secure context.
const clipboard = (write: (text: string) => Promise<void>) =>
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: write },
  });

it.each([
  { case: "a copy", write: () => Promise.resolve(), said: "Kopiert" },
  {
    case: "a refused copy",
    // oxlint-disable-next-line schnau/no-throwing-errors -- the stub rejects as the browser does
    write: () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError")),
    said: "Kopieren hat nicht geklappt",
  },
])("$case is said in a live region, again on a repeat press", async ({ write, said }) => {
  clipboard(write);

  await using view = await render(<AccountIdRow id="demo-lena" />);
  const button = view.getByRole("button", { name: /^Konto-ID demo-lena/ });

  await userEvent.click(button);

  await expect.element(view.getByText(said)).toBeVisible();
  expect(view.getByText(said).element().closest('[aria-live="polite"]')).not.toBeNull();

  // A screen reader reads a live region's additions and text changes, so the repeat must make one.
  const added: Array<string | null> = [];

  const observer = new MutationObserver((records) =>
    added.push(
      ...records.flatMap((record) =>
        record.type === "characterData"
          ? [record.target.textContent]
          : [...record.addedNodes].map((node) => node.textContent),
      ),
    ),
  );

  observer.observe(view.container, { childList: true, subtree: true, characterData: true });

  await userEvent.click(button);

  await expect.poll(() => added).toContain(said);
  observer.disconnect();
  await expect.element(view.getByText(said)).toBeVisible();
});

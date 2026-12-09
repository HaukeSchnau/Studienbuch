import { it } from "@effect/vitest";
import { page } from "vite-plus/test/browser";

it("clicks", async () => {
  await page.getByRole("button").click();

  // oxlint-disable-next-line studienbuch/no-frame-waits-in-browser-tests -- fixture: waiting for a frame
  await new Promise(requestAnimationFrame);

  // A click on the element itself is synthetic, and fine to wait for.
  await page.getByRole("button").click();
});

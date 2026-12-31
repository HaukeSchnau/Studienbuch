import { expect, test } from "playwright/test";

// No contract in docs/product/scenarios: this holds a technical promise, not a rule a student knows.
// The server prerenders the landing page without knowing the window. Where the browser's first render
// differs, React builds the page anew, and what the visitor pressed meanwhile is lost.
// 195 px are a phone of 390 points at 200 % zoom.
for (const width of [195, 320, 390, 1280]) {
  test(`the landing page keeps its prerendered markup at ${String(width)} px`, async ({ page }) => {
    const errors: Array<string> = [];

    page.on("pageerror", (error) => errors.push(error.message));
    // A dev instance's React only writes it to the console.
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat/iu.test(message.text()))
        errors.push(message.text());
    });

    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");

    const server = page.getByRole("button", { name: "Unser Server" });

    // The button is there before React is, so it is pressed until it answers.
    await expect(async () => {
      await server.click();
      expect(errors).toEqual([]);
      await expect(server).toHaveAttribute("aria-pressed", "true", { timeout: 500 });
    }).toPass({ timeout: 10_000 });

    expect(errors).toEqual([]);
  });
}

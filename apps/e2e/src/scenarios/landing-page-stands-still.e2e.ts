import { expect, test, type Page } from "playwright/test";

// No contract in docs/product/scenarios: the public accessibility statement (/barrierefreiheit)
// promises that one button stops the landing page's motion, and that reduced motion does too
// (WCAG 2.2.2). An animation that never ends and doesn't read `--loops` (site.css) fails here.

/** The names of what moves without end: CSS animations, and SVG morphs that run on their own clock. */
const endless = (page: Page) =>
  page.evaluate(() => [
    ...document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState === "running" &&
          animation.effect?.getComputedTiming().iterations === Infinity,
      )
      .map((animation) => (animation instanceof CSSAnimation ? animation.animationName : "script")),
    ...[...document.querySelectorAll("svg")].flatMap((svg) =>
      svg.querySelector("animate") !== null && !svg.animationsPaused() ? ["morph"] : [],
    ),
  ]);

test("one button stops everything on the landing page that moves without end", async ({ page }) => {
  await page.goto("/");

  // The morphs start once React is there, and the button answers from then on.
  await expect.poll(() => endless(page)).toContain("morph");

  await page.getByRole("button", { name: "Bewegung anhalten" }).click();
  await expect.poll(() => endless(page)).toEqual([]);

  await page.getByRole("button", { name: "Bewegung starten" }).click();
  await expect.poll(() => endless(page)).toContain("morph");
});

test("with reduced motion nothing moves without end, and the button isn't there", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const server = page.getByRole("button", { name: "Unser Server" });

  // A pressed button that answers says that React is there, which would start the morphs.
  await expect(async () => {
    await server.click();
    await expect(server).toHaveAttribute("aria-pressed", "true", { timeout: 500 });
  }).toPass();

  expect(await endless(page)).toEqual([]);
  await expect(page.getByRole("button", { name: /^Bewegung/u })).toHaveCount(0);
});

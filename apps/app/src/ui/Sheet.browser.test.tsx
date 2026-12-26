import { expect, it, vi } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { View } from "react-native";
import { page, userEvent } from "vite-plus/test/browser";

import { reduceMotion } from "../infra/testing/reduce-motion.ts";
import { render } from "../infra/testing/render.tsx";
import { Sheet } from "./Sheet.tsx";

const phone = { width: 390, height: 844 };

function Entry({
  onClose,
  foot = 0,
}: {
  readonly onClose: () => void;
  readonly foot?: number | undefined;
}) {
  return (
    <Sheet
      label="Hausaufgabe hinzufügen"
      heading={{ heading: "Hausaufgabe" }}
      onClose={onClose}
      footer={
        <>
          <View style={{ height: foot }} />
          <Button block label="Eintragen" onPress={() => undefined} />
        </>
      }
    >
      <View style={{ height: 1200 }} />
      <Text>Ganz unten</Text>
    </Sheet>
  );
}

it.each([
  { where: "a phone", ...phone, stands: true },
  { where: "a phone with its keyboard open", ...phone, keyboard: 336, stands: true },
  // The line that is typed would lie under the heading.
  {
    where: "a low phone with its keyboard open",
    width: 320,
    height: 568,
    keyboard: 253,
    foot: 80,
    stands: false,
  },
  // As a browser zoomed to 400 %: heading and button would take more than half of the sheet.
  { where: "a very low window", width: 320, height: 200, stands: false },
])(
  "in $where the heading stands above what scrolls: $stands",
  async ({ width, height, keyboard = 0, foot, stands }) => {
    await page.viewport(width, height);

    const viewport = window.visualViewport;

    if (viewport !== null) {
      vi.spyOn(viewport, "height", "get").mockReturnValue(height - keyboard);
    }

    await using _view = await render(<Entry onClose={() => undefined} foot={foot} />);

    await expect.element(page.getByText("Hausaufgabe", { exact: true })).toBeInViewport();
    page.getByText("Ganz unten").element().scrollIntoView();
    await expect.element(page.getByText("Ganz unten")).toBeInViewport();

    const heading = expect.element(page.getByText("Hausaufgabe", { exact: true }));

    await (stands ? heading.toBeInViewport() : heading.not.toBeInViewport());
    await expect.element(page.getByRole("button", { name: "Eintragen" })).toBeInViewport();
    vi.restoreAllMocks();
    await page.viewport(phone.width, phone.height);
  },
);

it("a wide window's sheet closes from its cross, which a phone's doesn't have", async () => {
  await using _still = await reduceMotion();
  const cross = page.getByRole("button", { name: "Schließen" });

  let closed = 0;

  await using _view = await render(<Entry onClose={() => (closed += 1)} />);
  await expect.element(page.getByText("Hausaufgabe", { exact: true })).toBeVisible();
  await expect.element(cross).not.toBeInTheDocument();

  await page.viewport(1280, 800);
  await userEvent.click(cross);
  await expect.poll(() => closed).toBe(1);
  await page.viewport(phone.width, phone.height);
});

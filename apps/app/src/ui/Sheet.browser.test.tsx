import { RegistryProvider, useAtom } from "@effect/atom-react";
import { expect, it, vi } from "@effect/vitest";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import * as Atom from "effect/reactivity/Atom";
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

const scrolls = (element: Element) => /auto|scroll/u.test(getComputedStyle(element).overflowY);

const isInScroller = (element: Element): boolean =>
  scrolls(element) || (element.parentElement !== null && isInScroller(element.parentElement));

/**
 * What a student can scroll on the page, each time it does from now on. The window around a sheet is
 * clipped, and the browser scrolls it while the sheet comes up with the focus in it.
 */
function recordScrolls() {
  const stop = new AbortController();
  const scrolled: Array<Element> = [];

  const record = ({ target }: Event) => {
    if (target instanceof Element && scrolls(target)) scrolled.push(target);
  };

  document.addEventListener("scroll", record, { capture: true, signal: stop.signal });

  return { scrolled, [Symbol.dispose]: () => stop.abort() };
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

    using record = recordScrolls();
    const { scrolled } = record;
    await using _view = await render(<Entry onClose={() => undefined} foot={foot} />);
    const title = page.getByText("Hausaufgabe", { exact: true });

    // Measured, it moves into what scrolls, which is nothing that opened at the sheet's end.
    await expect.poll(() => isInScroller(title.element())).toBe(!stands);
    await expect.element(title).toBeInViewport();
    // The click takes the browser several frames, in which a scroll would have begun.
    await userEvent.click(page.getByRole("button", { name: "Eintragen" }));
    expect(scrolled).toHaveLength(0);
    page.getByText("Ganz unten").element().scrollIntoView();
    await expect.element(page.getByText("Ganz unten")).toBeInViewport();

    const heading = expect.element(page.getByText("Hausaufgabe", { exact: true }));

    await (stands ? heading.toBeInViewport() : heading.not.toBeInViewport());
    await expect.element(page.getByRole("button", { name: "Eintragen" })).toBeInViewport();
    vi.restoreAllMocks();
    await page.viewport(phone.width, phone.height);
  },
);

it("what opens at a sheet's end comes into view, also where the heading scrolls along", async () => {
  await page.viewport(320, 200);
  const opened = Atom.make(false);

  const Opens = () => {
    const [open, setOpen] = useAtom(opened);

    return (
      <Sheet
        label="Hausaufgabe hinzufügen"
        heading={{ heading: "Hausaufgabe" }}
        onClose={() => undefined}
        footer={<Button block label="Datum" onPress={() => setOpen(true)} />}
      >
        <View style={{ height: 600 }} />
        {open ? <Text>Dezember</Text> : null}
      </Sheet>
    );
  };

  await using _view = await render(
    <RegistryProvider>
      <Opens />
    </RegistryProvider>,
  );

  await expect.element(page.getByText("Hausaufgabe", { exact: true })).toBeInViewport();
  await userEvent.click(page.getByRole("button", { name: "Datum" }));
  await expect.element(page.getByText("Dezember")).toBeInViewport();
  await page.viewport(phone.width, phone.height);
});

it("a heading that grows while it scrolls along is nothing that opened", async () => {
  await page.viewport(320, 200);
  const picked = Atom.make(false);

  const Picks = () => {
    const [on, setOn] = useAtom(picked);
    const leave = { label: "Verwerfen", onPress: () => undefined };

    return (
      <Sheet
        label="Note eintragen"
        // Beside the word that drops it, it takes a line more.
        heading={{ heading: "Note in Darstellendes Spiel", leave: on ? leave : undefined }}
        onClose={() => undefined}
        footer={<Button block label="Klausur" onPress={() => setOn(true)} />}
      >
        <View style={{ height: 600 }} />
        <Text>Ganz unten</Text>
      </Sheet>
    );
  };

  await using _view = await render(
    <RegistryProvider>
      <Picks />
    </RegistryProvider>,
  );

  const press = () => userEvent.click(page.getByRole("button", { name: "Klausur" }));

  await expect.element(page.getByRole("heading")).toBeInViewport();
  await press();
  await expect.element(page.getByText("Verwerfen")).toBeInViewport();
  using record = recordScrolls();

  // Two more clicks take the browser many frames, in which a scroll to the end would go on.
  await press();
  await press();
  expect(record.scrolled).toHaveLength(0);
  await expect.element(page.getByRole("heading")).toBeInViewport();
  await page.viewport(phone.width, phone.height);
});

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

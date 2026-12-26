import { assert, expect, it } from "@effect/vitest";
import { page } from "vite-plus/test/browser";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef } from "react";
import { Text, TextInput, View } from "react-native";

import { render } from "../infra/testing/render.tsx";
import { HeroScreen, type Scroller } from "./HeroScreen.tsx";
import { SecondPage } from "./SecondPage.tsx";
import { TwoPages, usePages, usePlaces } from "./TwoPages.tsx";

const folded = [466, 678] as const;
const open = [852, 883] as const;
const upright = [669, 951] as const;

/** The test's window, which gets its size back once the test ends. */
const resizable = () => {
  const { innerWidth, innerHeight } = window;

  return { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
};

/** A list with a field in it, and beside it what the list opens. One page shows the one touched last. */
function Pages() {
  const arrangement = usePages();
  const router = useRouter();
  const scroller = useRef<Scroller>(null);
  const { ansicht: touched } = useLocalSearchParams<{ ansicht?: string }>();
  const second = arrangement === "One" && touched === "Second";

  const opened = (
    <View style={{ height: 1500 }}>
      <Text>Das Halbjahr</Text>
    </View>
  );

  usePlaces(scroller, { view: second ? "Halbjahr" : "Liste", arrangement });

  return (
    <View style={{ position: "absolute", inset: 0 }}>
      <TwoPages
        arrangement={arrangement}
        onTouch={(ansicht) => router.setParams({ ansicht })}
        first={
          <HeroScreen title="Zwei Seiten" scroller={scroller}>
            <TextInput aria-label="Notiz" />
            {second ? opened : <View testID="liste" style={{ height: 3000 }} />}
          </HeroScreen>
        }
        second={<SecondPage arrangement={arrangement}>{opened}</SecondPage>}
      />
    </View>
  );
}

it("folding keeps the text, each view's place and the page touched last", async () => {
  await using _window = resizable();

  await page.viewport(...folded);
  await using view = await render(<Pages />);

  const note = view.getByRole("textbox", { name: "Notiz" });
  const opened = view.getByText("Das Halbjahr");

  /** The scroll view around the first page. */
  const list = () => {
    let at = note.element().parentElement;

    while (at !== null && getComputedStyle(at).overflowY !== "auto") at = at.parentElement;

    assert.isNotNull(at);

    return at;
  };

  const place = () => list().scrollTop;
  const box = () => list().getBoundingClientRect();

  await expect.element(note).toBeVisible();

  const field = note.element();

  assert.instanceOf(field, HTMLInputElement);
  // Not typed: Firefox scrolls to a field once more after typing, on a busy machine after the next line.
  field.value = "Seite 42";
  list().scrollTop = 900;
  await expect.poll(place).toBe(900);

  // One page becomes two, side by side, with the gap at the middle.
  await page.viewport(...open);
  await expect.element(opened).toBeVisible();
  assert.strictEqual(box().width, 426);
  assert.strictEqual(place(), 900);

  // Side by side becomes one above the other.
  await page.viewport(...upright);
  await expect.poll(() => box().width).toBe(669);
  assert.strictEqual(box().height, 475.5);
  assert.strictEqual(place(), 900);

  // Two become one: the page touched last, from its top.
  // Not a click: this window is taller than the test's, whose browser scales it and would miss.
  opened.element().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await page.viewport(...folded);
  await expect.element(view.getByTestId("liste")).not.toBeInTheDocument();
  await expect.element(opened).toBeVisible();
  await expect.poll(place).toBe(0);

  // Unfolded again, the list stands where it was left, with its text.
  await page.viewport(...open);
  await expect.element(view.getByTestId("liste")).toBeInTheDocument();
  await expect.poll(place).toBe(900);
  await expect.element(note).toHaveValue("Seite 42");
});

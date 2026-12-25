import { assert, expect, it } from "@effect/vitest";
import { page } from "vite-plus/test/browser";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, Text, TextInput, View } from "react-native";

import { render } from "../infra/testing/render.tsx";
import { TwoPages, usePages } from "./TwoPages.tsx";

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
  const { ansicht: touched } = useLocalSearchParams<{ ansicht?: string }>();
  const opened = <Text>Das Halbjahr</Text>;

  return (
    <View style={{ position: "absolute", inset: 0 }}>
      <TwoPages
        arrangement={arrangement}
        onTouch={(ansicht) => router.setParams({ ansicht })}
        first={
          <ScrollView testID="list" contentInsetAdjustmentBehavior="automatic">
            {arrangement === "One" && touched === "Second" ? opened : <Text>Die Liste</Text>}
            <TextInput aria-label="Notiz" />
            <View style={{ height: 3000 }} />
          </ScrollView>
        }
        second={opened}
      />
    </View>
  );
}

it("unfolding, turning and closing keep the text and the place, and closing the page touched last", async () => {
  await using _window = resizable();

  await page.viewport(...folded);
  await using view = await render(<Pages />);

  const list = view.getByTestId("list");

  await view.getByRole("textbox", { name: "Notiz" }).fill("Seite 42");
  list.element().scrollTop = 240;

  const kept = async () => {
    await expect.element(view.getByRole("textbox", { name: "Notiz" })).toHaveValue("Seite 42");
    assert.strictEqual(list.element().scrollTop, 240);
  };

  const boxes = () => ({
    list: list.element().getBoundingClientRect(),
    opened: view.getByText("Das Halbjahr").element().getBoundingClientRect(),
  });

  // One page becomes two, side by side, with the gap at the middle.
  await page.viewport(...open);
  await expect.element(view.getByText("Das Halbjahr")).toBeVisible();
  await kept();
  assert.strictEqual(boxes().list.width, 426);
  assert.strictEqual(boxes().opened.left, 426);

  // Side by side becomes one above the other.
  await page.viewport(...upright);
  await expect.poll(() => boxes().list.width).toBe(669);
  await kept();
  assert.strictEqual(boxes().opened.top, boxes().list.bottom);

  // Two become one: the page touched last.
  await view.getByText("Das Halbjahr").click();
  await page.viewport(...folded);
  await expect.element(view.getByText("Die Liste")).not.toBeInTheDocument();
  await expect.element(view.getByText("Das Halbjahr")).toBeVisible();
  await kept();
});

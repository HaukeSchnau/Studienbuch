import { expect, it } from "@effect/vitest";
import { Tokens } from "@stu/ui/Tokens";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { View } from "react-native";
import { page } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";
import { WebStyles } from "./WebStyles.tsx";

// A long word in a narrow window: at a syllable where it may take a hyphen, and without one where a
// hyphen would change it, as in a code.

/** The parts of a text's word, line by line. */
const lines = (element: Element) => {
  const text = element.firstChild;

  if (!(text instanceof globalThis.Text)) return [];

  const parts = new Map<number, string>();

  for (const [index, letter] of Array.from(text.data).entries()) {
    const range = document.createRange();

    range.setStart(text, index);
    range.setEnd(text, index + 1);

    // The first letter of a line also has a box at the end of the line before.
    const top = Math.round([...range.getClientRects()].at(-1)?.top ?? 0);

    parts.set(top, (parts.get(top) ?? "") + letter);
  }

  return [...parts.values()];
};

it("a long word breaks at a syllable in a narrow window, and a code or address keeps its letters", async () => {
  // Expo's page says so in the app (public/index.html), the test's page doesn't.
  document.documentElement.lang = "de";
  await page.viewport(Tokens.layout.reflowWidth - 1, 700);

  await using view = await render(
    <>
      <WebStyles />
      <View style={{ width: 70 }}>
        <Text testID="word">Angemeldet</Text>
        <Text testID="code" android_hyphenationFrequency="none">
          Angemeldet
        </Text>
        <Text testID="address">magdalena@beispielschule.example</Text>
        <Heading variant="headline" testID="title">
          Versuchsprotokoll an magdalena@beispielschule.example
        </Heading>
      </View>
    </>,
  );

  await expect.poll(() => lines(view.getByTestId("word").element())).toEqual(["Ange", "meldet"]);
  expect(lines(view.getByTestId("code").element())).not.toEqual(["Ange", "meldet"]);

  for (const id of ["address", "title"])
    expect(getComputedStyle(view.getByTestId(id).element()).hyphens).toBe("manual");
});

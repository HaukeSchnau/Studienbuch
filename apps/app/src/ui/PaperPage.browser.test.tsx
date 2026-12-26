import { expect, it } from "@effect/vitest";
import { Text, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { page } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";
import { PaperPage } from "./PaperPage.tsx";
import { UnderMenu } from "./useMenuLine.ts";

/** An iPad on its side: iOS starts a page below its menu, whose line ends 20 points above that. */
const bars = 96;

it.each([
  { where: "beside iPadOS's menu", menu: { dots: 0 }, paper: bars },
  { where: "above the paper where there is no menu", menu: undefined, paper: undefined },
])("the way back stands once, on the paper's edge, $where", async ({ menu, paper: starts }) => {
  const { innerWidth, innerHeight } = window;

  await using _window = {
    [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight),
  };

  await page.viewport(1180, 820);

  const pressed: Array<string> = [];

  await using view = await render(
    <SafeAreaInsetsContext value={{ top: bars, left: 0, right: 0, bottom: 0 }}>
      <UnderMenu value={menu}>
        <View style={{ position: "absolute", inset: 0 }}>
          <PaperPage width={640} onBack={() => pressed.push("back")} status={<Text>Offline</Text>}>
            <View testID="papier" style={{ height: 1500 }} />
          </PaperPage>
        </View>
      </UnderMenu>
    </SafeAreaInsetsContext>,
  );

  const back = view.getByRole("button", { name: "Zurück" });
  await expect.element(back).toBeVisible();
  expect(back.elements()).toHaveLength(1);
  expect(view.getByText("Offline").elements()).toHaveLength(1);

  const chevron = back.element().getBoundingClientRect();
  const paper = view.getByTestId("papier").element().getBoundingClientRect();

  // The glyph is drawn in the middle of its target, so it reaches a little past the paper's edge.
  expect(Math.abs(chevron.left - paper.left)).toBeLessThanOrEqual(12);

  if (starts === undefined) expect(chevron.bottom).toBeLessThanOrEqual(paper.top);
  else expect(chevron.bottom).toBeLessThanOrEqual(starts);

  await back.click();
  expect(pressed).toEqual(["back"]);
});

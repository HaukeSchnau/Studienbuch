import { assert, expect, it } from "@effect/vitest";
import { Link } from "@stu/ui/Link";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { type ReactNode, useReducer } from "react";
import { StyleSheet, Text, View } from "react-native";
import { page, userEvent } from "vite-plus/test/browser";

import { Kept } from "../features/device-status/Kept.ts";
import { NotebookKeys } from "../features/keys/NotebookKeys.ts";
import { render, type Screen } from "../infra/testing/render.tsx";
import { Banner } from "./Banner.tsx";
import { SheetRoom } from "./navigation/SheetRoom.ts";

const styles = StyleSheet.create({
  ways: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.lg },
});

/** The page under the notices, with its tabs at the bottom. */
function Screens() {
  return (
    <View style={{ flex: 1 }}>
      <View testID="page" style={{ flex: 1 }} />
      <Text style={{ height: 48 }}>Noten</Text>
    </View>
  );
}

const outdated = Kept.outdated(0, "device");

const signedOut = {
  text: Kept.signedOut("device"),
  action: <Link label="Anmelden" onPress={() => undefined} />,
};

const longest = {
  text: Kept.onTheOtherDevice(Option.none(), "private window"),
  action: <Link label="Hilfe holen" onPress={() => undefined} />,
};

const short = {
  text: NotebookKeys.unconfirmedCard,
  action: <Link label="Kurz bestätigen" onPress={() => undefined} />,
};

const twoWays = {
  text: Kept.signedOut("device"),
  action: (
    <View style={styles.ways}>
      <Link label="Geräte und Schlüssel" onPress={() => undefined} />
      <Link label="Später" onPress={() => undefined} />
    </View>
  ),
};

/** `ui` in a window of this size, which goes back to the test's own once the test ends. */
async function show(width: number, height: number, ui: ReactNode) {
  const { innerWidth, innerHeight } = window;

  await page.viewport(width, height);

  const view = await render(<View style={{ width, height }}>{ui}</View>);

  return {
    ...view,
    [Symbol.asyncDispose]: async () => {
      await view[Symbol.asyncDispose]();
      await page.viewport(innerWidth, innerHeight);
    },
  };
}

// A browser has no font scale. Half the window holds as little as the whole one at twice the text.
it.each([
  { where: "a small phone", width: 320, height: 568, notice: signedOut, way: "Anmelden" },
  {
    where: "a small phone at large text",
    width: 160,
    height: 284,
    notice: signedOut,
    way: "Anmelden",
  },
  {
    where: "a small phone at large text",
    width: 160,
    height: 284,
    notice: short,
    way: "Kurz bestätigen",
  },
  { where: "a phone at large text", width: 196, height: 426, notice: longest, way: "Hilfe holen" },
  { where: "a phone held sideways", width: 667, height: 375, notice: longest, way: "Hilfe holen" },
  { where: "a browser at 400 %", width: 320, height: 256, notice: longest, way: "Hilfe holen" },
  {
    where: "a zoomed page with two ways out",
    width: 320,
    height: 256,
    notice: twoWays,
    way: "Später",
  },
])(
  'on $where the way out "$way" and the tabs are in reach',
  async ({ width, height, notice, way }) => {
    await using view = await show(
      width,
      height,
      <Banner notice={notice}>
        <Screens />
      </Banner>,
    );

    await expect.element(view.getByRole("button", { name: way })).toBeInViewport({ ratio: 1 });
    await expect.element(view.getByText("Noten")).toBeInViewport({ ratio: 1 });

    const under = view.getByTestId("page").element().getBoundingClientRect();
    assert.isAtLeast(under.height, height / 4);

    // All of it is one text for a screen reader, and scrolling shows its end.
    const text = view.getByText(notice.text).element();
    assert.isAtLeast(text.getBoundingClientRect().width, width / 4);
    const scroller = text.closest("[role=banner] > div");
    assert.isNotNull(scroller);
    scroller.scrollTop = scroller.scrollHeight;
    assert.isAtMost(
      text.getBoundingClientRect().bottom,
      Math.ceil(scroller.getBoundingClientRect().bottom),
    );
  },
);

const done = () => true;

/** Two notices, the first of which goes once its way out is pressed. */
function Both() {
  const [updated, update] = useReducer(done, false);

  return (
    <Banner
      notice={
        updated
          ? undefined
          : {
              text: outdated,
              action: <Link label="Aktualisieren" onPress={update} />,
            }
      }
    >
      <Banner notice={signedOut}>
        <Taken />
        <Screens />
      </Banner>
    </Banner>
  );
}

/** What the screens hear that the notices take. */
function Taken() {
  return <Text testID="taken">{SheetRoom.useTakenByBanner().height}</Text>;
}

/**
 * The window and the notices in it, once each is measured. Until then a notice counts as a full third,
 * so the second one isn't there yet even where it has room.
 */
const measured = (view: Screen) => {
  const heights = view
    .getByRole("banner")
    .elements()
    .map((notice) => notice.getBoundingClientRect().height);

  const all = heights.reduce((sum, height) => sum + height, 0);
  const taken = Number(view.getByTestId("taken").element().textContent);

  return {
    window: `${String(window.innerWidth)} x ${String(window.innerHeight)}`,
    notices: Math.abs(all - taken) < 1 ? heights.length : "not measured",
    share: all / window.innerHeight,
  };
};

it.each([
  { where: "a small phone", width: 375, height: 667, notices: 1 },
  { where: "a phone", width: 390, height: 844, notices: 2 },
  { where: "a tablet", width: 1024, height: 1366, notices: 2 },
])(
  "on $where $notices of two notices show, in about a third of it",
  async ({ width, height, notices }) => {
    await using view = await show(width, height, <Both />);

    await expect
      .poll(() => measured(view))
      .toMatchObject({ window: `${String(width)} x ${String(height)}`, notices });

    assert.isAtMost(measured(view).share, 0.36);
  },
);

it("the notice that waits shows once the first is gone", async () => {
  await using view = await show(375, 667, <Both />);

  await expect.poll(() => measured(view)).toMatchObject({ window: "375 x 667", notices: 1 });
  await expect.element(view.getByText(signedOut.text)).not.toBeInTheDocument();
  await userEvent.click(view.getByRole("button", { name: "Aktualisieren" }));
  await expect.element(view.getByRole("button", { name: "Anmelden" })).toBeInViewport({ ratio: 1 });
  await expect.element(view.getByText(outdated)).not.toBeInTheDocument();
});

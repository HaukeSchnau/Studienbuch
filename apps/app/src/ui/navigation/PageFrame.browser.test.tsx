import { assert, expect, it } from "@effect/vitest";
import { Frame } from "@stu/ui/Frame";
import { Text, useWindowDimensions } from "react-native";

import { render } from "../../infra/testing/render.tsx";
import { PageFrame } from "./PageFrame.tsx";

function Sizes() {
  const frame = Frame.useFrame();

  return (
    <>
      <Text>{`window ${String(useWindowDimensions().height)}`}</Text>
      <Text>{`page ${String(frame.height)}`}</Text>
    </>
  );
}

// Else a tablet's page would turn from two pages into one, or back, under somebody who types.
it("a page keeps its height while a keyboard covers part of it and pushes it up", async () => {
  const viewport = window.visualViewport;

  assert.isNotNull(viewport);

  await using view = await render(
    <PageFrame>
      <Sizes />
    </PageFrame>,
  );

  const whole = window.innerHeight;

  await expect.element(view.getByText(`page ${String(whole)}`)).toBeVisible();

  // What a browser reports with a keyboard 200 points high, having scrolled 50 to the field.
  Object.defineProperty(viewport, "height", { configurable: true, value: whole - 200 });
  Object.defineProperty(viewport, "offsetTop", { configurable: true, value: 50 });

  try {
    viewport.dispatchEvent(new Event("resize"));

    await expect.element(view.getByText(`window ${String(whole - 200)}`)).toBeVisible();
    await expect.element(view.getByText(`page ${String(whole)}`)).toBeVisible();
  } finally {
    Reflect.deleteProperty(viewport, "height");
    Reflect.deleteProperty(viewport, "offsetTop");
    viewport.dispatchEvent(new Event("resize"));
  }
});

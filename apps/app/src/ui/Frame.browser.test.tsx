import { expect, it } from "@effect/vitest";
import { Frame } from "@stu/ui/Frame";
import { renderToString } from "react-dom/server";
import { Text } from "react-native";

import { render } from "../infra/testing/render.tsx";

const Width = () => <Text>{`${String(Frame.useFrame().width)} Punkte`}</Text>;

// The landing page is prerendered without a window. Where the browser's first render differs, React
// throws the markup away.
it("a prerendered page's first render knows no window, and any other one does", async () => {
  expect(window.innerWidth).not.toBe(Frame.unknown.width);
  // React renders a page it takes over as it renders it here.
  expect(renderToString(<Width />)).toContain(`${String(Frame.unknown.width)} Punkte`);

  await using view = await render(<Width />);

  await expect.element(view.getByText(`${String(window.innerWidth)} Punkte`)).toBeVisible();
});

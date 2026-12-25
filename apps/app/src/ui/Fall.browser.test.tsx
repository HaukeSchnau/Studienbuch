import { useAtom } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { Fall } from "@stu/ui/Fall";
import { Press } from "@stu/ui/Press";
import * as Atom from "effect/reactivity/Atom";
import { View } from "react-native";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../infra/testing/render.tsx";

// @stu/ui has no browser runner, so its Fall is tested here.

const front = Atom.make(true);

/** A layer that falls 20 points a second, on a screen that another tab may cover. */
function Sky() {
  const [shown, setShown] = useAtom(front);

  return (
    <View>
      <Press accessibilityRole="button" onPress={() => setShown((last) => !last)}>
        <View style={{ width: 44, height: 44 }} />
      </Press>
      <View style={{ display: shown ? "flex" : "none" }}>
        <Fall height={200} seconds={10} runs={shown}>
          <View />
        </Fall>
      </View>
    </View>
  );
}

it("goes on from its place after another tab hid it, so the snow ends with its last flake", async () => {
  await using view = await render(<Sky />);
  const tab = view.getByRole("button");
  const falls = () => document.getAnimations().filter((each) => each.playState !== "finished");

  await expect.poll(falls).toHaveLength(1);

  const [fall] = falls();

  // Seven seconds in, without waiting for them.
  if (fall !== undefined) fall.currentTime = 7000;

  await userEvent.click(tab);

  expect(fall?.playState).toBe("paused");

  await userEvent.click(tab);

  expect(fall?.playState).toBe("running");
  expect(Number(fall?.currentTime)).toBeGreaterThanOrEqual(7000);
  expect(falls()).toEqual([fall]);
});

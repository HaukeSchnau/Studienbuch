import { assert, it } from "@effect/vitest";

import { toShow } from "./showing.ts";

const view = { top: 100, bottom: 600 };

it.each([
  { name: "leaves alone what shows whole", opened: { top: 200, bottom: 400 }, by: 0 },
  { name: "scrolls down to what ends below", opened: { top: 450, bottom: 700 }, by: 124 },
  { name: "scrolls up to what begins above", opened: { top: 60, bottom: 300 }, by: -64 },
  { name: "shows the top of what is too tall", opened: { top: 300, bottom: 1200 }, by: 176 },
])("$name", ({ opened, by }) => {
  assert.strictEqual(toShow(opened, view), by);
});

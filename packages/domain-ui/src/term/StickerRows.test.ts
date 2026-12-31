import { expect, it } from "@effect/vitest";

import { StickerRows } from "./StickerRows.ts";

it.each([
  { name: "a few stay large", count: 7, width: 306, perRow: 7, size: 28 },
  {
    name: "eleven fit one row on a phone of 390 points",
    count: 11,
    width: 306,
    perRow: 11,
    size: 22,
  },
  { name: "eleven break evenly on one of 320", count: 11, width: 236, perRow: 6, size: 28 },
  { name: "nothing has been laid out yet", count: 11, width: 0, perRow: 1, size: 22 },
])("$name", ({ count, width, perRow, size }) => {
  expect(StickerRows.fit(count, width)).toEqual({ perRow, size });
});

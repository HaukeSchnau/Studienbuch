import { assert, it } from "@effect/vitest";

import { columns } from "./sticker-columns.ts";

const names = ["Mathematik", "Französisch", "Darstellendes Spiel", "Politik-Wirtschaft"];

it.each([
  { name: "three on a phone of 390 points", names, room: 334, fontScale: 1, expected: 3 },
  { name: "two at 320 points", names, room: 264, fontScale: 1, expected: 2 },
  { name: "two at large text", names, room: 334, fontScale: 1.5, expected: 2 },
  { name: "one below the other at the largest", names, room: 334, fontScale: 3.1, expected: 1 },
  {
    name: "two for a longer word",
    names: [...names, "Naturwissenschaften"],
    room: 334,
    fontScale: 1,
    expected: 2,
  },
  {
    name: "one for a teacher's name that is longer than the subjects",
    names: ["Kunst", "Musik", "Deutsch"],
    notes: ["KU1 · Ostermann"],
    room: 334,
    fontScale: 2.5,
    expected: 1,
  },
  {
    name: "no more than there are",
    names: ["Kunst", "Musik"],
    room: 334,
    fontScale: 1,
    expected: 2,
  },
])("$name", ({ names, notes = [], room, fontScale, expected }) => {
  assert.strictEqual(columns({ names, notes }, room, fontScale), expected);
});

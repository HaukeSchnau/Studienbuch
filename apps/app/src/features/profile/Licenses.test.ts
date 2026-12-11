import { assert, it } from "@effect/vitest";

import { Licenses } from "./Licenses.ts";

it("joins a paragraph's hard line breaks but keeps lists and indented lines", () => {
  const text = [
    "Permission is hereby granted, free of charge, to any person",
    "obtaining a copy of this software.",
    "",
    "Redistribution requires:",
    "1. Redistributions of source code must retain",
    "   the above copyright notice.",
    "- a dash item",
    "(b) a lettered item",
  ].join("\n");

  assert.strictEqual(
    Licenses.reflow(text),
    [
      "Permission is hereby granted, free of charge, to any person obtaining a copy of this software.",
      [
        "Redistribution requires:",
        "1. Redistributions of source code must retain",
        "   the above copyright notice.",
        "- a dash item",
        "(b) a lettered item",
      ].join("\n"),
    ].join("\n\n"),
  );
});

it("lists every bundled package once, so each has its own route", () => {
  const keys = Licenses.all.map((each) => each.key);

  assert.strictEqual(new Set(keys).size, keys.length);
});

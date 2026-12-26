import { describe, expect, it } from "@effect/vitest";

import { AddressFit } from "./AddressFit.ts";

describe("AddressFit", () => {
  it.each([
    {
      name: "leaves one that fits",
      address: "ida@example.org",
      room: 350,
      is: { lines: ["ida@example.org"], scale: 1 },
    },
    {
      name: "shrinks one that is a little too long",
      address: "ida.blumenthal@example.org",
      room: 290,
      is: { lines: ["ida.blumenthal@example.org"], scale: 0.91 },
    },
    {
      name: "breaks a longer one behind the @ alone, not behind a hyphen",
      address: "neu-ida.blumenthal@example.org",
      room: 270,
      is: { lines: ["neu-ida.blumenthal@", "example.org"], scale: 1 },
    },
    {
      name: "shrinks a part that is too long alone",
      address: "ida-marie.blumenthal@example.org",
      room: 220,
      is: { lines: ["ida-marie.blumenthal@", "example.org"], scale: 0.86 },
    },
    {
      name: "stays readable where even that isn't enough",
      address: "ida-marie.blumenthal@example.org",
      room: 120,
      is: { lines: ["ida-marie.blumenthal@", "example.org"], scale: 0.85 },
    },
    {
      name: "keeps the sign behind it on its line",
      address: "ida.blumenthal@example.org",
      room: 290,
      after: "?",
      is: { lines: ["ida.blumenthal@example.org"], scale: 0.88 },
    },
    {
      name: "grows at the largest text only until its longer part fills the line, as a heading",
      address: "ida@example.org",
      room: 350,
      fontScale: 3.1,
      is: { lines: ["ida@", "example.org"], scale: 0.83 },
    },
  ])("$name", ({ address, room, after, fontScale = 1, is }) => {
    expect(AddressFit.fit(address, "900", { size: 22, fontScale, room, after })).toEqual(is);
  });
});

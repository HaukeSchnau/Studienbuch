import { describe, expect, it } from "@effect/vitest";

import { AddressFit } from "./AddressFit.ts";

describe("AddressFit", () => {
  it.each([
    {
      name: "leaves one that fits",
      address: "ida@example.org",
      room: 350,
      is: { text: "ida@example.org", scale: 1, holds: true },
    },
    {
      name: "shrinks one that is a little too long",
      address: "ida.blumenthal@example.org",
      room: 290,
      is: { text: "ida.blumenthal@example.org", scale: 0.91, holds: true },
    },
    {
      name: "breaks a longer one behind the @ alone, not behind a hyphen",
      address: "neu-ida.blumenthal@example.org",
      room: 270,
      is: { text: "neu-ida.blumenthal@\nexample.org", scale: 1, holds: true },
    },
    {
      name: "shrinks a part that is too long alone",
      address: "ida-marie.blumenthal@example.org",
      room: 220,
      is: { text: "ida-marie.blumenthal@\nexample.org", scale: 0.86, holds: true },
    },
    {
      name: "says when even that isn't enough, as at large text",
      address: "ida-marie.blumenthal@example.org",
      room: 120,
      is: { text: "ida-marie.blumenthal@\nexample.org", scale: 0.85, holds: false },
    },
    {
      name: "keeps the sign behind it on its line",
      address: "ida.blumenthal@example.org",
      room: 290,
      after: "?",
      is: { text: "ida.blumenthal@example.org", scale: 0.88, holds: true },
    },
  ])("$name", ({ address, room, after, is }) => {
    expect(AddressFit.fit(address, "900", { size: 22, room, after })).toEqual(is);
  });
});

import { describe, expect, it } from "@effect/vitest";

import { Flight } from "./Flight.ts";

const cell: Flight.Spot = { x: 254, y: 414, size: 40 };
const head: Flight.Spot = { x: 20, y: 460, size: 100 };
const trip = (id = "a"): Flight.Trip => ({ id, from: cell });

const opening: Flight.Event = { is: "opening" };
const laidOut: Flight.Event = { is: "laidOut", to: head };
const landed: Flight.Event = { is: "landed" };
const closing: Flight.Event = { is: "closing", from: head, to: cell, speed: 300 };
const arrived: Flight.Event = { is: "arrived" };
const gone: Flight.Event = { is: "gone" };

const go = (state: Flight.State, of: Flight.Trip, ...events: ReadonlyArray<Flight.Event>) =>
  events.reduce((now, event) => Flight.next(now, of, event), state);

const fly = (...events: ReadonlyArray<Flight.Event>) => {
  const one = trip();

  return go(Flight.start(one), one, ...events);
};

describe("Flight", () => {
  it("empties the place from the flight out until the sticker is home", () => {
    const events = [opening, laidOut, landed, closing, gone, arrived];

    const away = [0, 1, 2, 3, 4, 5, 6].map((count) =>
      Flight.isAway(fly(...events.slice(0, count)), "a"),
    );

    expect(away).toEqual([false, true, true, true, true, true, false]);
  });

  it.each([
    ["before it opened", []],
    ["on the way out", [opening]],
    ["on the way out, laid out", [opening, laidOut]],
    ["with the sticker in it", [opening, laidOut, landed]],
  ])("is home when the sheet goes without closing: %s", (_, events) => {
    expect(fly(...events, gone)).toEqual(Flight.home);
  });

  it("is home at once when its place is gone, so nothing holds the sheet any more", () => {
    expect(fly(opening, laidOut, landed, { ...closing, to: undefined })).toEqual(Flight.home);
  });

  it("leaves from where the sheet rests unless a finger moved it", () => {
    expect(fly(opening, laidOut, landed, { is: "closing", to: cell })).toMatchObject({
      from: head,
    });
  });

  it("flies to a sheet that was laid out before it began to show", () => {
    expect(fly(laidOut, opening)).toEqual(fly(opening, laidOut));
    expect(fly(laidOut)).toMatchObject({ at: "waiting" });
  });

  it("turns back on the way out", () => {
    expect(fly(opening, laidOut, closing)).toMatchObject({ at: "back", from: head, to: cell });
  });

  it.each(["a", "b"])("a tap on %s during the way back is a trip of its own", (id) => {
    const [first, second] = [trip(), trip(id)];
    const back = go(Flight.start(first), first, opening, laidOut, landed, closing);

    // The first sheet and its sticker end late.
    const waiting = go(Flight.start(second), first, arrived, gone);

    expect(Flight.isAway(back, "a")).toBe(true);
    expect(waiting).toEqual(Flight.start(second));
    expect(go(waiting, second, opening)).toMatchObject({ at: "out" });
  });
});

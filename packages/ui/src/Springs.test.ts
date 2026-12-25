import { describe, expect, it } from "@effect/vitest";
import * as Record from "effect/Record";

import { Springs } from "./Springs.ts";

/** A spring stepped as the phones step it, for the closed form to agree with. */
function stepped({ stiffness, damping }: Springs.Spring, seconds: number, speed: number) {
  const step = 1e-5;
  let x = 0;
  let v = speed;

  for (let time = 0; time < seconds; time += step) {
    v += (stiffness * (1 - x) - damping * v) * step;
    x += v * step;
  }

  return x;
}

describe("Springs", () => {
  it.each([
    { name: "page", speed: 0 },
    { name: "page", speed: 6 },
    { name: "release", speed: 0 },
    { name: "marker", speed: -3 },
  ] as const)("$name from speed $speed runs as the physics say", ({ name, speed }) => {
    const spring = Springs.springs[name];

    for (const seconds of [0, 0.05, 0.15, 0.4]) {
      expect(Springs.position(spring, seconds, speed)).toBeCloseTo(
        stepped(spring, seconds, speed),
        2,
      );
    }
  });

  it.each(Record.keys(Springs.springs))("%s ends its CSS easing at rest", (name) => {
    const { transitionDuration, transitionTimingFunction } = Springs.css(name);
    const stops = transitionTimingFunction.slice("linear(".length, -1).split(",").map(Number);

    expect(stops[0]).toBe(0);
    expect(stops.at(-2)).toBeCloseTo(1, 2);
    expect(stops.at(-1)).toBe(1);
    expect(stops.every(Number.isFinite)).toBe(true);
    expect(Number.parseInt(transitionDuration, 10)).toBeLessThan(1000);
  });
});

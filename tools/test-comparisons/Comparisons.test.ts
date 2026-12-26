import { assert, describe, expect, it, vi } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { CivilTime } from "../../packages/core/src/civil-time/CivilTime.ts";

/* oxlint-disable anti-slop/no-unknown-parameters -- a comparison takes whatever a test compares */

const date = Schema.decodeSync(CivilTime.PlainDate);

class Refused extends Schema.TaggedError<Refused>()("Refused", { id: Schema.String }) {}

class Closed {
  readonly #held: number;

  constructor(held: number) {
    this.#held = held;
  }

  get held() {
    return this.#held;
  }
}

/** Two values that differ, each made anew, by what hides the difference. */
const pairs = {
  "a date": [() => date("2026-08-01"), () => date("2027-07-31")],
  "a date in a row": [
    () => ({ start: Option.some([date("2026-08-01")]) }),
    () => ({ start: Option.some([date("2027-07-31")]) }),
  ],
  "a date in a map": [
    () => new Map([["start", date("2026-08-01")]]),
    () => new Map([["start", date("2027-07-31")]]),
  ],
  "a secret": [() => Redacted.make({ key: "a" }), () => Redacted.make({ key: "b" })],
  "a tagged error": [
    () => Exit.fail(Refused.make({ id: "a" })),
    () => Exit.fail(Refused.make({ id: "b" })),
  ],
} as const;

const comparisons = {
  toEqual: (left: unknown, right: unknown) => expect(left).toEqual(right),
  toStrictEqual: (left: unknown, right: unknown) => expect(left).toStrictEqual(right),
  toMatchObject: (left: unknown, right: unknown) =>
    expect({ held: left }).toMatchObject({ held: right }),
  toContainEqual: (left: unknown, right: unknown) => expect([left]).toContainEqual(right),
  toHaveBeenCalledWith: (left: unknown, right: unknown) => {
    const called = vi.fn();
    called(left);
    expect(called).toHaveBeenCalledWith(right);
  },
  "assert.deepStrictEqual": (left: unknown, right: unknown) => assert.deepStrictEqual(left, right),
};

const cases = Object.entries(comparisons).flatMap(([name, compare]) =>
  Object.entries(pairs).map(([kind, [one, other]]) => ({ name, compare, kind, one, other })),
);

describe("Comparisons", () => {
  it.each(cases)("$name tells $kind from another", ({ compare, one, other }) => {
    expect(() => compare(one(), other())).toThrow();
    compare(one(), one());
  });

  it.each(Object.entries(comparisons))(
    "%s refuses two objects it can't see into, instead of calling them equal",
    (_, compare) => {
      expect(() => compare(new Closed(1), new Closed(2))).toThrow("list no properties");
    },
  );

  it("still take a matcher in the place of a date", () => {
    expect({ start: date("2026-08-01") }).toEqual({ start: expect.anything() });
  });

  it("run in every project", () => {
    const root = new URL("../../", import.meta.url);

    const projects = NodeFS.globSync(["vite.config.ts", "{apps,packages}/*/vite.config.ts"], {
      cwd: NodeURL.fileURLToPath(root),
    })
      .map((file) => ({ file, text: NodeFS.readFileSync(new URL(file, root), "utf8") }))
      .filter(({ text }) => /\btest: \{/u.test(text))
      .map(({ file, text }) => ({
        file,
        projects: Math.max(1, [...text.matchAll(/\btest: \{\s+name: /gu)].length),
        loading: [...text.matchAll(/tools\/test-comparisons\/Comparisons\.setup\.ts"/gu)].length,
      }));

    expect(projects.length).toBeGreaterThan(4);
    expect(projects.filter((each) => each.loading !== each.projects)).toEqual([]);
  });
});

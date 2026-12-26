import { assert, describe, expect, it, vi } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { CivilTime } from "../../packages/core/src/civil-time/CivilTime.ts";

/* oxlint-disable anti-slop/no-unknown-parameters -- a comparison takes whatever a test compares */

const date = Schema.decodeSync(CivilTime.PlainDate);

const setup = "tools/test-comparisons/Comparisons.setup.ts";

const loaded = {
  setupFiles: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
};

const Project = Schema.Struct({ test: Schema.optional(Schema.Struct(loaded)) });

// A project written as text is another package's config, which the test finds by itself.
const Config = Schema.Struct({
  test: Schema.optional(
    Schema.Struct({
      ...loaded,
      projects: Schema.optional(Schema.Array(Schema.Union([Schema.String, Project]))),
    }),
  ),
});

const decodeConfig = Schema.decodeUnknownSync(Config);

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
  "a label on a secret": [
    () => Redacted.make("a", { label: "one" }),
    () => Redacted.make("a", { label: "two" }),
  ],
  "what is listed beside a date": [
    () => Object.assign(date("2026-08-01"), { period: 1 }),
    () => Object.assign(date("2026-08-01"), { period: 2 }),
  ],
  "a date from none": [() => null, () => date("2026-08-01")],
  "a date from its text": [() => "2026-08-01", () => date("2026-08-01")],
  "an object that lists nothing from an empty one": [() => ({}), () => new Closed(1)],
  "a date in a set": [
    () => new Set([date("2026-08-01"), date("2026-08-02")]),
    () => new Set([date("2026-08-01"), date("2026-08-03")]),
  ],
  "one of several errors": [
    () => new AggregateError([Refused.make({ id: "a" })], "both"),
    () => new AggregateError([Refused.make({ id: "b" })], "both"),
  ],
} as const;

const itself = (id: string) => {
  const error = new Error(id);
  error.cause = error;

  return { error, secret: Redacted.make({ error }) };
};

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

  it.each(Object.entries(comparisons))("%s follows what holds itself, to its end", (_, compare) => {
    compare(itself("a"), itself("a"));
    expect(() => compare(itself("a"), itself("b"))).toThrow();
  });

  it.each(Object.entries(comparisons))("%s takes a set and a map in any order", (_, compare) => {
    const [one, other] = [() => date("2026-08-01"), () => date("2026-08-02")];

    compare(new Set([one(), other()]), new Set([other(), one()]));
    compare(
      new Map([
        [one(), 1],
        [other(), 1],
      ]),
      new Map([
        [other(), 1],
        [one(), 1],
      ]),
    );

    expect(() =>
      compare(
        new Map([
          [one(), 1],
          [other(), 2],
        ]),
        new Map([
          [other(), 1],
          [one(), 2],
        ]),
      ),
    ).toThrow();
  });

  it("read a property under a symbol", () => {
    const at = Symbol("at");

    class Box {
      readonly [at]: CivilTime.PlainDate;

      constructor(day: string) {
        this[at] = date(day);
      }
    }

    expect(new Box("2026-08-01")).toEqual(new Box("2026-08-01"));
    expect(new Box("2026-08-01")).not.toEqual(new Box("2026-08-02"));
  });

  it("still take a matcher in the place of a date", () => {
    expect({ start: date("2026-08-01") }).toEqual({ start: expect.anything() });
  });

  it("run in every project", async () => {
    const root = new URL("../../", import.meta.url);

    const files = NodeFS.globSync(["vite.config.ts", "{apps,packages,tools}/*/vite.config.ts"], {
      cwd: NodeURL.fileURLToPath(root),
    });

    const loading = await Promise.all(
      files.map(async (file) => {
        const { default: config } = await import(new URL(file, root).href);
        const { test } = decodeConfig(config);

        const own = (test?.projects ?? [{ test }]).flatMap((project) =>
          Predicate.isString(project) ? [] : [project],
        );

        return test === undefined
          ? []
          : own.map((project, index) => ({
              project: `${file} ${index}`,
              loads: [project.test?.setupFiles ?? []].flat().some((each) => each.endsWith(setup)),
            }));
      }),
    );

    expect(loading.flat().length).toBeGreaterThan(5);
    expect(loading.flat().filter(({ loads }) => !loads)).toEqual([]);
  });
});

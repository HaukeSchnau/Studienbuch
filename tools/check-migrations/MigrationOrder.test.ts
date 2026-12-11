import { expect, it } from "@effect/vitest";

import { MigrationOrder } from "./MigrationOrder.ts";

const newest = { name: "20261127204940_retention_sweep", id: "main" };

it("passes a tree that adds nothing, or adds on top of main's newest", () => {
  expect(MigrationOrder.follow([], newest)).toEqual({ late: [], detached: null });
  expect(
    MigrationOrder.follow([{ name: "20261128061500_a", id: "a", prevIds: ["main"] }], null),
  ).toEqual({ late: [], detached: null });
  expect(
    MigrationOrder.follow(
      [
        { name: "20261128061500_b", id: "b", prevIds: ["a"] },
        { name: "20261128061400_a", id: "a", prevIds: ["main"] },
      ],
      newest,
    ),
  ).toEqual({ late: [], detached: null });
});

it("names a migration that sorts before main's newest", () => {
  // A sibling merged a newer migration first.
  expect(
    MigrationOrder.follow([{ name: "20261127200000_a", id: "a", prevIds: ["older"] }], newest),
  ).toEqual({
    late: ["20261127200000_a"],
    detached: { name: "20261127200000_a", parent: newest.name },
  });
});

it("names a migration that sorts after main's newest but was generated before it", () => {
  // The sibling generated its migration first and merged it later.
  expect(
    MigrationOrder.follow([{ name: "20261128061500_a", id: "a", prevIds: ["older"] }], newest),
  ).toEqual({ late: [], detached: { name: "20261128061500_a", parent: newest.name } });
});

it("names a migration generated beside another of this tree's instead of on top of it", () => {
  expect(
    MigrationOrder.follow(
      [
        { name: "20261128061400_a", id: "a", prevIds: ["main"] },
        { name: "20261128061500_b", id: "b", prevIds: ["main"] },
      ],
      newest,
    ),
  ).toEqual({ late: [], detached: { name: "20261128061500_b", parent: "20261128061400_a" } });
});

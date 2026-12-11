import { describe, expect, it } from "@effect/vitest";

import { ExpandOnly } from "./ExpandOnly.ts";
import { MainMigrations } from "./MainMigrations.ts";

const added = (sql: string) =>
  ExpandOnly.findings(new Map(), [{ name: "20261212000000_next", sql }]);

describe("a device migration main lacks", () => {
  it.each([
    ["DROP VIEW `Homework`;", "drops"],
    ["DROP INDEX IF EXISTS `base_row_Homework_dueOn`;", "drops"],
    ["ALTER TABLE `sync_outbox` DROP COLUMN `sealed`;", "drops"],
    ["ALTER TABLE `sync_outbox` RENAME COLUMN `at` TO `queued_at`;", "renames"],
    ["CREATE TABLE `__new_sync_space` (`id` text PRIMARY KEY);", "copies a table"],
    ["ALTER TABLE `sync_outbox` ADD `origin` text NOT NULL;", "adds a required column"],
    ["CREATE VIEW `Homework` AS select space, id from sync_row_view;", "creates a view"],
    ["CREATE UNIQUE INDEX `sync_space_kind` ON `sync_space` (`kind`);", "adds a unique index"],
    ["CREATE INDEX `base_row_x` ON `base_row` (space,id);", "indexes a row table"],
    ["CREATE INDEX `pending_row_x` ON `pending_row` (space,id);", "indexes a row table"],
  ])("fails %s, with or without a marker", (statement, change) => {
    expect(added(statement)).toMatchObject([{ change: expect.stringContaining(change) }]);
    expect(added(`-- contract: #290 stopped using it\n${statement}`)).toHaveLength(1);
  });

  it.each([
    "CREATE TABLE `sync_note` (`id` text PRIMARY KEY NOT NULL, `body` text);",
    "ALTER TABLE `sync_outbox` ADD `origin` text;",
    "ALTER TABLE `sync_outbox` ADD `origin` text DEFAULT 'drop' NOT NULL;",
    "CREATE INDEX `sync_outbox_at` ON `sync_outbox` (`at`);",
    "-- Views leave the migrations.\nSELECT 1;",
  ])("passes %s", (statement) => {
    expect(added(statement)).toEqual([]);
  });
});

it("fails a migration main has that this tree lacks or changed", () => {
  const main = new Map([
    ["20261211000000_a", "SELECT 1;"],
    ["20261211000001_b", "SELECT 1;"],
    ["20261211000002_c", "SELECT 1;"],
  ]);

  expect(
    ExpandOnly.findings(main, [
      { name: "20261211000000_a", sql: "SELECT 1;" },
      { name: "20261211000002_c", sql: "SELECT 2;" },
    ]).map(({ migration, change }) => [migration, change.split(";")[0]]),
  ).toEqual([
    ["20261211000001_b", "is on main and missing here"],
    ["20261211000002_c", "differs from main's"],
  ]);

  // b merged into main after this branch left it: the branch is behind, not a revert.
  expect(
    ExpandOnly.findings(
      main,
      [
        { name: "20261211000000_a", sql: "SELECT 1;" },
        { name: "20261211000002_c", sql: "SELECT 1;" },
      ],
      new Set(["20261211000001_b"]),
    ),
  ).toEqual([]);
});

it("flags the views and row indexes main's device migrations wrote before the rule", () => {
  const { deviceFolder } = MainMigrations;

  const changes = new Set(
    MainMigrations.readLocal(deviceFolder)
      .filter((name) => name < "20261211214658_views_from_code")
      .flatMap((name) =>
        ExpandOnly.findings(new Map(), [{ name, sql: MainMigrations.readSql(deviceFolder, name) }]),
      )
      .map(({ change }) => change.split(",")[0]),
  );

  expect(changes).toEqual(
    new Set([
      "creates a view",
      "drops something an older build may still read",
      "indexes a row table",
    ]),
  );
});

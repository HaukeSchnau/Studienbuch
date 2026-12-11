// A rollback opens the device's database with an older build, which runs no migration on it, and a
// phone's rolls back to its store binary's bundle, any release (ADR 0041). So device migrations only
// expand, and no marker passes a finding. docs/internals/migrations.md has the rule.
import { Contract } from "./Contract.ts";
import { MigrationSql } from "./MigrationSql.ts";

export interface Finding {
  readonly migration: string;
  /** The statement's first line, or empty for a whole migration. */
  readonly statement: string;
  readonly change: string;
}

/** Each change an older build can't open, tried in order; the first match names it. */
const changes: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bCREATE\s+TABLE\s+[`"]?__new_/iu, "copies a table to change it, which drops the original"],
  [/\bDROP\b/iu, "drops something an older build may still read"],
  [/\bRENAME\b/iu, "renames something an older build reads by its old name"],
  [
    Contract.requiredColumn,
    "adds a required column without a default, which an older build leaves empty",
  ],
  [/\bCREATE\s+VIEW\b/iu, "creates a view, which each build makes from its own code at open"],
  [
    /\bCREATE\s+UNIQUE\s+INDEX\b/iu,
    "adds a unique index, which writes of an older build may break",
  ],
  [
    /\bINDEX\b[^;]*?\bON\s+[`"]?(?:base_row|pending_row)\b/iu,
    "indexes a row table, which each build does from its own code at open",
  ],
];

/**
 * What a device migration on this tree does that an older build can't open: a migration main has
 * that this tree lacks or changed, unless it landed after this branch left main (`landedSince`),
 * and each statement of one main lacks that narrows the schema.
 */
export function findings(
  main: ReadonlyMap<string, string>,
  local: ReadonlyArray<{ readonly name: string; readonly sql: string }>,
  landedSince: ReadonlySet<string> = new Set(),
): ReadonlyArray<Finding> {
  const here = new Map(local.map(({ name, sql }) => [name, sql]));

  const kept = [...main].flatMap(([migration, sql]): ReadonlyArray<Finding> => {
    const now = here.get(migration);

    if (now === sql || (now === undefined && landedSince.has(migration))) return [];

    return [
      {
        migration,
        statement: "",
        change:
          now === undefined
            ? "is on main and missing here; a revert keeps a device migration and fixes forward"
            : "differs from main's; a device that ran main's never runs it again",
      },
    ];
  });

  const added = local
    .filter(({ name }) => !main.has(name))
    .flatMap(({ name: migration, sql }) =>
      MigrationSql.chunks(sql).flatMap(({ code }): ReadonlyArray<Finding> => {
        const bare = MigrationSql.withoutLiterals(code);
        const change = changes.find(([pattern]) => pattern.test(bare))?.[1];

        return change === undefined
          ? []
          : [{ migration, statement: code.split("\n")[0] ?? code, change }];
      }),
    );

  return [...kept, ...added];
}

export * as ExpandOnly from "./ExpandOnly.ts";

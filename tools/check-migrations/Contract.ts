// A rollback deploys the release before on the newer schema (Migrations.ts accepts a database
// ahead of the code), so a migration may only remove or tighten what that release no longer uses.
// docs/internals/migrations.md has the rule and how to follow it.
import { MigrationSql } from "./MigrationSql.ts";

export const doc = "docs/internals/migrations.md";

export interface Finding {
  readonly migration: string;
  /** The statement's first line. */
  readonly statement: string;
  /** What the statement does that the release before may still depend on. */
  readonly change: string;
  /** The pull request a `-- contract: #<n>` comment above the statement names. */
  readonly contract: number | null;
}

const name = String.raw`(?:"[^"]*"|\w+)`;
const table = String.raw`(?:${name}\.)?(${name})`;

const createdTable = new RegExp(
  String.raw`\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${table}`,
  "giu",
);

const targets = [
  new RegExp(String.raw`\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${table}`, "iu"),
  new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${table}`, "iu"),
  new RegExp(String.raw`\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${table}`, "iu"),
  new RegExp(String.raw`\bINDEX\b[^;]*?\bON\s+(?:ONLY\s+)?${table}`, "iu"),
];

// A column's definition ends at a comma outside parentheses, as in `numeric(8,2)`, and its
// parentheses nest, as in `DEFAULT (lower('x'))`.
const definition = String.raw`(?:\((?:[^()]|\([^()]*\))*\)|[^(),;])*`;
const nullDefault = String.raw`[\s(]*NULL[\s)]*(?:NOT\b|CONSTRAINT\b|$)`;

/** Each change the release before may depend on, tried in order; the first match names it. */
const changes: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\bDROP\s+DEFAULT\b|\bSET\s+DEFAULT\s+NULL\b/iu,
    "drops a default the release before may rely on when it inserts",
  ],
  // Dropping NOT NULL loosens a column, which expands.
  [/\bDROP\b(?!\s+NOT\s+NULL\b)/iu, "drops something the release before may still use"],
  [/\bRENAME\b/iu, "renames something the release before still uses by its old name"],
  [/\bSET\s+NOT\s+NULL\b/iu, "makes a column required that the release before may leave empty"],
  [
    new RegExp(String.raw`\bALTER\s+COLUMN\s+${name}\s+(?:SET\s+DATA\s+)?TYPE\b`, "iu"),
    "changes a column's type under the release before",
  ],
  [
    /\bADD\s+(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|EXCLUDE)\b|\bCREATE\s+UNIQUE\s+INDEX\b/iu,
    "adds a constraint that writes of the release before may break",
  ],
  [
    new RegExp(
      String.raw`\bADD\s+(?:COLUMN\s+)?(?!${definition}\b(?:DEFAULT\b(?!${nullDefault})|GENERATED\b))` +
        String.raw`${definition}\bNOT\s+NULL\b`,
      "iu",
    ),
    "adds a required column without a default, which inserts of the release before leave empty",
  ],
];

const referencedTable = new RegExp(String.raw`^\s*${table}`, "u");

interface ForeignKey {
  readonly from: string;
  readonly to: string;
  readonly cascades: boolean;
}

/** The foreign keys a statement on table `from` adds, each with whether deletes cascade. */
const foreignKeys = (from: string, bare: string) =>
  bare
    .split(/\bREFERENCES\b/iu)
    .slice(1)
    .flatMap((clause): ReadonlyArray<ForeignKey> => {
      const to = referencedTable.exec(clause)?.[1];

      return to === undefined
        ? []
        : [{ from, to: unquote(to), cascades: /\bON\s+DELETE\s+CASCADE\b/iu.test(clause) }];
    });

/**
 * The new tables whose rows a delete in an older table reaches, through cascading keys. A key into
 * one of them, or into an older table, blocks that delete unless it cascades too: `SET NULL` and
 * `SET DEFAULT` fail on a required column or a missing default.
 */
function reachedByDeletes(keys: ReadonlyArray<ForeignKey>, isNew: (it: string) => boolean) {
  const reached = new Set<string>();
  let grew = true;

  while (grew) {
    grew = false;

    for (const { from, to, cascades } of keys) {
      if (cascades && !reached.has(from) && (!isNew(to) || reached.has(to))) {
        reached.add(from);
        grew = true;
      }
    }
  }

  return reached;
}

const unquote = (it: string) => (it.startsWith('"') ? it.slice(1, -1) : it.toLowerCase());

/** A string literal's text could read as a keyword, so the patterns see it emptied. */
const withoutLiterals = (code: string) => code.replaceAll(/'(?:[^']|'')*'/gu, "''");

const contractOf = (comments: ReadonlyArray<string>) => {
  for (const comment of comments) {
    const match = /^contract:\s*#(\d+)\b/iu.exec(comment);

    if (match?.[1] !== undefined) return Number(match[1]);
  }

  return null;
};

/**
 * The statements in `added`, the migrations main lacks, that remove or tighten something the
 * release before may use. A table that `added` creates is new to that release, except where a
 * foreign key from it keeps that release from deleting a row of an older table.
 */
export function findings(added: ReadonlyArray<{ readonly name: string; readonly sql: string }>) {
  const chunks = added.flatMap(({ name: migration, sql }) =>
    MigrationSql.chunks(sql).map((chunk) => ({
      migration,
      bare: withoutLiterals(chunk.code),
      ...chunk,
    })),
  );

  const created = new Set(
    chunks.flatMap(({ bare }) =>
      [...bare.matchAll(createdTable)].map(([, it = ""]) => unquote(it)),
    ),
  );

  // Names are unquoted once, here and in `foreignKeys`, so `"Space"` and `space` stay apart.
  const isNew = (it: string) => created.has(it);

  const targetOf = (bare: string) => {
    const target = targets.map((it) => it.exec(bare)?.[1]).find((it) => it !== undefined);

    return target === undefined ? undefined : unquote(target);
  };

  const newKeys = chunks.flatMap(({ bare }) => {
    const target = targetOf(bare);

    return target !== undefined && isNew(target) ? foreignKeys(target, bare) : [];
  });

  const reached = reachedByDeletes(newKeys, isNew);

  const changeOf = (bare: string) => {
    const target = targetOf(bare);

    if (target === undefined || !isNew(target)) {
      return changes.find(([pattern]) => pattern.test(bare))?.[1];
    }

    const blocking = foreignKeys(target, bare).find(
      ({ to, cascades }) => !cascades && (!isNew(to) || reached.has(to)),
    );

    if (blocking === undefined) return undefined;

    return `adds a foreign key to "${blocking.to}", so deletes of the release before that reach it may fail`;
  };

  return chunks.flatMap(({ migration, bare, code, comments }): ReadonlyArray<Finding> => {
    const change = changeOf(bare);

    if (change === undefined) return [];

    return [
      { migration, statement: code.split("\n")[0] ?? code, change, contract: contractOf(comments) },
    ];
  });
}

/** The findings without a marker that names a pull request the deployed release has. */
export const unsafe = (all: ReadonlyArray<Finding>, deployed: ReadonlySet<number>) =>
  all.filter(({ contract }) => contract === null || !deployed.has(contract));

export * as Contract from "./Contract.ts";

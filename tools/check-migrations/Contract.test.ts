import { describe, expect, it } from "@effect/vitest";

import { Contract } from "./Contract.ts";
import { MainMigrations } from "./MainMigrations.ts";

const one = (sql: string) => Contract.findings([{ name: "20261212000000_next", sql }]);

describe("a statement that removes or tightens an existing table's shape", () => {
  it.each([
    ['ALTER TABLE "t" DROP COLUMN "c";', "drops"],
    ['DROP TABLE "t";', "drops"],
    ['DROP INDEX "t_c";', "drops"],
    ['ALTER TABLE "t" DROP CONSTRAINT "t_pkey";', "drops"],
    ['ALTER TABLE "t" ALTER COLUMN "c" DROP DEFAULT;', "drops a default"],
    ['ALTER TABLE "t" ALTER COLUMN "c" SET DEFAULT NULL;', "drops a default"],
    ['ALTER TABLE "t" ALTER COLUMN "c" SET NOT NULL;', "makes a column required"],
    ['ALTER TABLE "t" ALTER COLUMN "c" SET/**/NOT NULL;', "makes a column required"],
    ['ALTER TABLE "t" RENAME COLUMN "a" TO "b";', "renames"],
    ['ALTER TABLE "t" RENAME TO "u";', "renames"],
    ['ALTER TABLE "t" ALTER COLUMN "c" SET DATA TYPE bigint;', "changes a column's type"],
    ['ALTER TABLE "t" ALTER COLUMN "c" TYPE bigint USING "c"::bigint;', "changes a column's type"],
    ['ALTER TABLE "t" ADD CONSTRAINT "t_c" UNIQUE("c");', "adds a constraint"],
    ['ALTER TABLE "t" ADD PRIMARY KEY ("a","b");', "adds a constraint"],
    ['CREATE UNIQUE INDEX "t_c" ON "t" ("c");', "adds a constraint"],
    ['ALTER TABLE "t" ADD COLUMN "c" integer NOT NULL;', "adds a required column"],
    ['ALTER TABLE "t" ADD COLUMN "ratio" numeric(8,2) NOT NULL;', "adds a required column"],
    ['ALTER TABLE "t" ADD COLUMN "c" integer DEFAULT NULL NOT NULL;', "adds a required column"],
    ['ALTER TABLE "t" ADD COLUMN "c" integer DEFAULT (NULL) NOT NULL;', "adds a required column"],
    [
      'ALTER TABLE "t" ADD COLUMN "c" integer DEFAULT ( ( NULL ) ) NOT NULL;',
      "adds a required column",
    ],
    [
      'ALTER TABLE "t" ADD COLUMN "c" integer DEFAULT (NULL) CONSTRAINT "c_required" NOT NULL;',
      "adds a required column",
    ],
  ])("fails %s without a marker, and passes with one", (statement, change) => {
    const [finding] = one(statement);

    expect(finding?.change).toContain(change);
    expect(Contract.unsafe(one(statement), new Set())).toHaveLength(1);

    const marked = one(`-- contract: #290 stopped using "c"\n${statement}`);

    expect(marked).toMatchObject([{ contract: 290 }]);
    expect(Contract.unsafe(marked, new Set([290]))).toEqual([]);
  });
});

it("fails a marker that names a pull request not merged into main", () => {
  const marked = one('-- contract: #999\nALTER TABLE "t" DROP COLUMN "c";');

  expect(Contract.unsafe(marked, new Set([290]))).toEqual(marked);
});

it("reads the marker only above its own statement", () => {
  const sql = [
    '-- contract: #290\nALTER TABLE "t" DROP COLUMN "a";',
    'ALTER TABLE "t" DROP COLUMN "b";',
  ].join("--> statement-breakpoint\n");

  expect(one(sql).map(({ contract }) => contract)).toEqual([290, null]);
});

it.each([
  'ALTER TABLE "t" ADD COLUMN "c" integer;',
  'ALTER TABLE "t" ADD COLUMN "c" jsonb DEFAULT \'[]\' NOT NULL;',
  'ALTER TABLE "t" ALTER COLUMN "c" DROP NOT NULL;',
  'CREATE INDEX "t_c" ON "t" ("c") WHERE c is not null;',
  'ALTER TABLE "t" ADD COLUMN "c" boolean DEFAULT (NULL IS NULL) NOT NULL;',
  'UPDATE "t" SET "note" = \'DROP COLUMN, then RENAME\';',
  '-- Older rows drop out of the sweep.\nINSERT INTO "t" ("c") SELECT "id" FROM "u";',
])("passes %s, which only expands", (statement) => {
  expect(one(statement)).toEqual([]);
});

it("passes any statement on a table that the new migrations create", () => {
  expect(
    Contract.findings([
      { name: "20261212000000_a", sql: 'CREATE TABLE "n" (\n\t"id" text PRIMARY KEY\n);' },
      {
        name: "20261212000001_b",
        sql: [
          'ALTER TABLE "n" ADD CONSTRAINT "n_id_fkey" FOREIGN KEY ("id") REFERENCES "t"("id") ON DELETE cascade;',
          'ALTER TABLE "n" ADD CONSTRAINT "n_n_fkey" FOREIGN KEY ("id") REFERENCES "n"("id") ON DELETE cascade;',
          'CREATE UNIQUE INDEX "n_id" ON "n" ("id");',
          'ALTER TABLE "n" ADD COLUMN "c" integer NOT NULL;',
        ].join("--> statement-breakpoint\n"),
      },
    ]),
  ).toEqual([]);
});

it.each([
  'CREATE TABLE "n" ("id" text PRIMARY KEY);--> statement-breakpoint\nALTER TABLE "n" ADD CONSTRAINT "n_id_fkey" FOREIGN KEY ("id") REFERENCES "t"("id");',
  'CREATE TABLE "n" (\n\t"id" text PRIMARY KEY REFERENCES "t"("id") ON DELETE restrict\n);',
  // SET NULL fails on a required column, and SET DEFAULT on a default no row of "t" has.
  'CREATE TABLE "n" ("id" text NOT NULL);--> statement-breakpoint\nALTER TABLE "n" ADD CONSTRAINT "n_id_fkey" FOREIGN KEY ("id") REFERENCES "t"("id") ON DELETE set null;',
  'CREATE TABLE "n" (\n\t"a" text REFERENCES "u"("id") ON DELETE cascade,\n\t"b" text REFERENCES "t"("id")\n);',
  // "Space" is an older table, and the new table space is another one.
  'CREATE TABLE space ("id" text PRIMARY KEY);--> statement-breakpoint\nCREATE TABLE "n" ("s" text REFERENCES "Space"("id"));',
  // A delete in "t" cascades into "n", where the key from "m" blocks it.
  [
    'CREATE TABLE "n" ("id" text PRIMARY KEY REFERENCES "t"("id") ON DELETE cascade);',
    'CREATE TABLE "m" ("n_id" text REFERENCES "n"("id"));',
  ].join("--> statement-breakpoint\n"),
])(
  "fails a new table's foreign key that keeps the release before from deleting from an older one: %s",
  (sql) => {
    expect(one(sql)).toMatchObject([{ change: expect.stringContaining("foreign key to") }]);
  },
);

it("flags what main's migrations did before the rule, and no other", () => {
  // Each migration as if it were the only one main lacked, so earlier tables count as existing.
  const flagged = MainMigrations.readLocal(MainMigrations.serverFolder)
    .filter((name) => name <= "20261211153444_admission_claim")
    .toSorted()
    .flatMap((name) =>
      Contract.findings([{ name, sql: MainMigrations.readSql(MainMigrations.serverFolder, name) }]),
    )
    .map(
      ({ migration, statement }) =>
        `${migration}: ${statement.replace(/ ADD CONSTRAINT "\w+"/u, "")}`,
    );

  expect(flagged).toEqual([
    '20261029112151_school_access: ALTER TABLE "school_access" FOREIGN KEY ("school_id") REFERENCES "space"("id");',
    '20261029112151_school_access: ALTER TABLE "school_access" FOREIGN KEY ("notebook_id") REFERENCES "space"("id");',
    '20261107122950_access_code: ALTER TABLE "access_code" FOREIGN KEY ("school_id") REFERENCES "space"("id");',
    '20261117185447_accounts_without_address: ALTER TABLE "access_code" ALTER COLUMN "max_uses" SET NOT NULL;',
    '20261117185447_accounts_without_address: CREATE UNIQUE INDEX "auth_account_provider_account" ON "auth_account" ("providerId","accountId");',
    '20261118060638_retired_card_digest: ALTER TABLE "retired_card" DROP COLUMN "public_key";',
    '20261118060638_retired_card_digest: ALTER TABLE "retired_card" ADD PRIMARY KEY ("account_id","digest");',
    '20261210134034_processing_agreement: ALTER TABLE "processing_agreement" FOREIGN KEY ("school_id") REFERENCES "space"("id");',
  ]);
});

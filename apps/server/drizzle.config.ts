import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // The sync engine's tables live with the engine, and their migrations with the app's.
  schema: [
    "./src/infra/database/Schema.ts",
    "./src/restore/DeletionListTables.ts",
    "./src/auth/AuthTables.ts",
    "./src/infra/mail/MailTables.ts",
    "./src/school/SchoolTables.ts",
    "./src/school/SchoolExitTables.ts",
    "./src/demo/DemoTables.ts",
    "./src/keys/KeyTables.ts",
    "./src/account/DeletionTables.ts",
    "./src/account/InactiveAccountsTables.ts",
    "./src/account/InstructedDeletionTables.ts",
    "./src/auth/LockoutTables.ts",
    "./src/import/source/SourceTables.ts",
    "./src/sync/CompactionTables.ts",
    "./src/updates/UpdatesTables.ts",
    "../../packages/sync/src/server/Tables.ts",
  ],
  out: "./migrations",
  // Effect's cluster migrates its own tables, and `prepare` keeps its own migration history.
  tablesFilter: ["!cluster_*", "!studienbuch_migration"],
});

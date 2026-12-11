import * as WaSqlite from "@journeyapps/wa-sqlite";
import SQLiteESMFactory from "@journeyapps/wa-sqlite/dist/mc-wa-sqlite.mjs";
import wasmUrl from "@journeyapps/wa-sqlite/dist/mc-wa-sqlite.wasm";
import { AccessHandlePoolVFS } from "@journeyapps/wa-sqlite/src/examples/AccessHandlePoolVFS.js";

// For opfs.worker.browser.test.ts: runs the page's SQL on a kept database with PowerSync's own
// build of the same wa-sqlite release, which builds from M5.9 until packages/sqlite-wasm shipped,
// and answers with the rows it read or the reason it failed. It opens the file as opfs.worker.ts
// did then, written out here so that a change there can't change what this test compares against.

type Answer =
  | { readonly rows: Array<Array<SQLiteCompatibleType | null>> }
  | { readonly failure: string };

const run = async (hex: string, sql: string): Promise<Answer> => {
  const module = await SQLiteESMFactory({ locateFile: () => wasmUrl });
  const sqlite3 = WaSqlite.Factory(module);
  const vfs = await AccessHandlePoolVFS.create(self.name, module);

  sqlite3.vfs_register(vfs, true);
  module.ccall("sqlite3mc_vfs_create", "number", ["string", "number"], [self.name, 1]);

  const db = await sqlite3.open_v2("encrypted.sqlite");
  const rows: Array<Array<SQLiteCompatibleType | null>> = [];

  await sqlite3.exec(
    db,
    `PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4; PRAGMA key = "x'${hex}'";
     PRAGMA locking_mode = exclusive; PRAGMA journal_mode = wal;`,
  );
  await sqlite3.exec(db, sql, (row) => rows.push(row));
  await sqlite3.close(db);
  await vfs.close();

  return { rows };
};

self.addEventListener(
  "message",
  ({ data: [hex, sql] }: MessageEvent<[hex: string, sql: string]>) =>
    void run(hex, sql).then(
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker posts to its page, which takes no target origin
      (answer) => self.postMessage(answer),
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker posts to its page, which takes no target origin
      (cause: unknown) => self.postMessage({ failure: String(cause) } satisfies Answer),
    ),
  { once: true },
);

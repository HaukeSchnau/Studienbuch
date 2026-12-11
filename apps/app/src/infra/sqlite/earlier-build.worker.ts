import * as WaSqlite from "@journeyapps/wa-sqlite";
import SQLiteESMFactory from "@journeyapps/wa-sqlite/dist/mc-wa-sqlite.mjs";
import wasmUrl from "@journeyapps/wa-sqlite/dist/mc-wa-sqlite.wasm";
import { AccessHandlePoolVFS } from "@journeyapps/wa-sqlite/src/examples/AccessHandlePoolVFS.js";

// For opfs.worker.browser.test.ts: runs the page's SQL on a database as builds before M5.9 left
// it, `db.sqlite` in the pool of the directory the worker's name gives, unencrypted, in WAL mode.

self.addEventListener(
  "message",
  ({ data: sql }: MessageEvent<string>) =>
    void (async () => {
      const module = await SQLiteESMFactory({ locateFile: () => wasmUrl });
      const sqlite3 = WaSqlite.Factory(module);
      const vfs = await AccessHandlePoolVFS.create(self.name, module);

      sqlite3.vfs_register(vfs, false);

      const db = await sqlite3.open_v2("db.sqlite", undefined, self.name);

      await sqlite3.exec(db, "PRAGMA locking_mode = exclusive; PRAGMA journal_mode = wal;");
      await sqlite3.exec(db, sql);

      // As when the tab closed: the WAL keeps what this wrote, and nothing checkpointed it.
      await vfs.close();

      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker posts to its page, which takes no target origin
      self.postMessage("done");
    })(),
  { once: true },
);

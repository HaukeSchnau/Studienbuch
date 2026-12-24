// oxlint-disable-next-line import/no-unassigned-import -- the shim has to run before wa-sqlite loads
import "./import-meta-shim.ts";
import * as WaSqlite from "@journeyapps/wa-sqlite";
import SQLiteESMFactory from "@stu/sqlite-wasm/mc-wa-sqlite.mjs";
import wasmUrl from "@stu/sqlite-wasm/mc-wa-sqlite.wasm";
import { AccessHandlePoolVFS } from "@journeyapps/wa-sqlite/src/examples/AccessHandlePoolVFS.js";

// Effect's `OpfsWorker.run` for Metro and SQLite3 Multiple Ciphers: the wasm is a Metro asset, the
// worker's name is the database's directory or `:memory:`, and a kept database's key is the page's
// first message (database.web.ts). It keeps Effect's protocol, so the page uses Effect's unchanged
// `SqliteClient.layer`, apart from update hooks, which the app never installs.

/** The page's first message for a kept database, and its word that a new key is stored. */
type Page = ["key", hex: string, fresh: boolean] | ["stored"];

type Message =
  | [id: number, sql: string, params: Array<SQLiteCompatibleType | null>]
  | ["close"]
  | Page;

type Failure = string | { readonly message: string; readonly code: number };

type Reply =
  | ["ready", Failure | undefined, undefined]
  | ["closed"]
  | [number, Failure | undefined, [Array<Array<string>>, Array<Array<SQLiteCompatibleType | null>>]]
  | [number, Failure, undefined];

type Row = Array<SQLiteCompatibleType | null>;

interface Opened {
  readonly sqlite3: SQLiteAPI;
  readonly db: number;
  readonly release: () => Promise<void>;
  /** Deletes the plaintext copy, once the page stored a new key. */
  readonly stored: () => void;
}

const reply = (message: Reply) =>
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker posts to its page, which takes no target origin
  self.postMessage(message);

const memory = ":memory:";

// What builds before M5.9 kept, unencrypted. The encrypted database has a name of its own, so an
// older build that runs once more never opens it (database.web.ts).
const plaintext = "db.sqlite";
const encrypted = "encrypted.sqlite";

// What one database needs at most: itself, its WAL and a journal. A plaintext copy beside it needs
// as many again. Firefox syncs the disk at least six times per file from start to close, so the
// pool's own default of six files made both take seconds on a slow disk.
const files = 3;

class FilePool extends AccessHandlePoolVFS {
  /** The pool fills an empty directory itself, with its default. */
  override addCapacity(count: number) {
    return super.addCapacity(this.getCapacity() === 0 ? files : count);
  }
}

const failure = (cause: unknown): Failure =>
  cause instanceof WaSqlite.SQLiteError
    ? { message: cause.message, code: cause.code }
    : String(cause);

// The page says so once it stored a new key, which can be before this worker opened its database.
const keyStored = new Promise<void>((resolve) => {
  self.addEventListener("message", ({ data }: MessageEvent<Message>) => {
    if (data[0] === "stored") resolve();
  });
});

const key =
  self.name === memory
    ? undefined
    : new Promise<{ readonly hex: string; readonly fresh: boolean }>((resolve) => {
        self.addEventListener(
          "message",
          ({ data }: MessageEvent<Message>) => {
            if (data[0] === "key") resolve({ hex: data[1], fresh: data[2] });
          },
          { once: true },
        );
      });

/** The first column of a statement's first row. */
const value = async (sqlite3: SQLiteAPI, db: number, sql: string) => {
  for await (const statement of sqlite3.statements(db, sql)) {
    if ((await sqlite3.step(statement)) === WaSqlite.SQLITE_ROW)
      return sqlite3.column(statement, 0);
  }

  return null;
};

const open = async (): Promise<Opened | { readonly failure: Failure }> => {
  const module = await SQLiteESMFactory({ locateFile: () => wasmUrl });
  const sqlite3 = WaSqlite.Factory(module);

  if (key === undefined) {
    return {
      sqlite3,
      db: await sqlite3.open_v2(memory),
      release: () => Promise.resolve(),
      stored: () => undefined,
    };
  }

  const { hex, fresh } = await key;

  // The page sends a key from the keychain (database.web.ts); nothing else may reach the PRAGMA.
  if (!/^[0-9a-f]{64}$/u.test(hex)) return { failure: "The database key is not 32 bytes as hex" };

  const directory = self.name;
  const vfs = new FilePool(directory, module);

  await vfs.isReady();

  // The pool holds this worker's files only, so it is the default, and ATTACH finds the plaintext
  // database in it. Multiple Ciphers wraps it in a VFS that encrypts each page.
  sqlite3.vfs_register(vfs, true);

  const wrapped = module.ccall(
    "sqlite3mc_vfs_create",
    "number",
    ["string", "number"],
    [directory, 1],
  );

  if (wrapped !== WaSqlite.SQLITE_OK)
    return { failure: { message: "sqlite3mc_vfs_create failed", code: wrapped } };

  const exists = (file: string) => {
    const found = new DataView(new ArrayBuffer(4));
    vfs.jAccess(file, WaSqlite.SQLITE_ACCESS_EXISTS, found);

    return found.getInt32(0, true) === 1;
  };

  // A first start cut short leaves too few files, and a build before M5.9 that ran once more takes
  // some of this database's.
  const missing = (exists(plaintext) ? 2 * files : files) - vfs.getCapacity();

  if (missing > 0) await vfs.addCapacity(missing);

  // The main file goes last, so while it exists the next start finds what is left.
  const remove = (file: string) => {
    for (const name of [`${file}-wal`, `${file}-journal`, file]) vfs.jDelete(name, 0);
  };

  // A failed delete leaves the plaintext to the next start, which deletes it again. It fails
  // nothing else: the copy is safe, and a throw would stop the worker's queue.
  const forgetPlaintext = () => {
    try {
      remove(plaintext);
    } catch {
      return;
    }
  };

  // A new key opens no file an earlier one made: the browser cleared IndexedDB but kept OPFS. What
  // that file held is lost either way, so the device starts clean and syncs. A stored key that
  // doesn't open the file fails the start instead and keeps the file.
  if (fresh) remove(encrypted);

  const db = await sqlite3.open_v2(encrypted);

  // SQLCipher 4's format with a raw key, as on the phones. One connection owns the file (ADR 0014),
  // so the WAL needs no shared memory, and a write costs a tenth of the default journal's. The mode
  // comes before the first read: in the default mode Multiple Ciphers calls the pool's missing
  // shared-memory methods for a WAL database, and the wasm aborts.
  await sqlite3.exec(
    db,
    `PRAGMA cipher = 'sqlcipher'; PRAGMA legacy = 4; PRAGMA key = "x'${hex}'";
     PRAGMA locking_mode = exclusive; PRAGMA journal_mode = wal;`,
  );

  // Multiple Ciphers encrypts no temporary file, and a large sort spills into one. Each commit
  // reaches the disk before the plaintext copy is deleted below.
  await sqlite3.exec(db, "PRAGMA temp_store = memory; PRAGMA synchronous = full;");

  if (exists(plaintext)) {
    if ((await value(sqlite3, db, "select count(*) from sqlite_schema")) === 0) {
      await copyPlaintext(sqlite3, db);
    }

    // A database with a schema holds the copy, and the plaintext beside it is a crash's leftover
    // or one that an older build made since. Under a new key it stays until the page stored the
    // key, because the copy is lost with a key that never got stored (database.web.ts).
    if (!fresh) forgetPlaintext();
  }

  return { sqlite3, db, release: () => vfs.close(), stored: forgetPlaintext };
};

// One transaction, so a crash leaves either the whole copy or an empty database, and the next start
// copies again. Tables first, then indexes, views and triggers, each in the order they were made.
const copyPlaintext = async (sqlite3: SQLiteAPI, db: number) => {
  await sqlite3.exec(db, `ATTACH DATABASE '${plaintext}' AS plaintext KEY ''`);

  try {
    const schema: Array<Row> = [];

    await sqlite3.exec(
      db,
      `select type, name, sql from plaintext.sqlite_schema
       where sql is not null and name not like 'sqlite_%'
       order by type != 'table', rowid`,
      (row) => schema.push(row),
    );

    const sequences = await value(
      sqlite3,
      db,
      "select count(*) from plaintext.sqlite_schema where name = 'sqlite_sequence'",
    );

    const version = await value(sqlite3, db, "pragma plaintext.user_version");

    await sqlite3.exec(db, "begin");

    for (const [type, name, sql] of schema) {
      await sqlite3.exec(db, String(sql));

      if (type === "table") {
        const table = `"${String(name).replaceAll('"', '""')}"`;

        await sqlite3.exec(db, `insert into main.${table} select * from plaintext.${table}`);
      }
    }

    // Copying the rows moved each sequence only to its table's highest id.
    if (sequences === 1) {
      await sqlite3.exec(
        db,
        `delete from main.sqlite_sequence;
         insert into main.sqlite_sequence select * from plaintext.sqlite_sequence`,
      );
    }

    await sqlite3.exec(db, `pragma main.user_version = ${Number(version)}; commit`);
  } finally {
    // Only a failed copy is still in its transaction.
    if (sqlite3.get_autocommit(db) === 0) await sqlite3.exec(db, "rollback");

    await sqlite3.exec(db, "DETACH DATABASE plaintext");
  }
};

// Each query awaits the API, so a queue keeps them in the order the page sent them.
const serve = ({ sqlite3, db, release, stored }: Opened) => {
  const handle = async (message: Exclude<Message, Page>) => {
    // The page deletes a database right after closing it. Safari releases a dead worker's OPFS
    // access handles only some time later, so the worker closes them and says so (database.web.ts).
    if (message[0] === "close") {
      await sqlite3.close(db);
      await release();
      reply(["closed"]);
      self.close();

      return;
    }

    const [id, sql, params] = message;

    try {
      const found: Array<Row> = [];
      const columns: Array<Array<string>> = [];

      for await (const statement of sqlite3.statements(db, sql)) {
        let names: Array<string> | undefined;
        sqlite3.bind_collection(statement, params);

        while ((await sqlite3.step(statement)) === WaSqlite.SQLITE_ROW) {
          names ??= sqlite3.column_names(statement);
          found.push(sqlite3.row(statement));
          columns.push(names);
        }
      }

      reply([id, undefined, [columns, found]]);
    } catch (cause) {
      reply([id, failure(cause), undefined]);
    }
  };

  let queue = Promise.resolve();

  void keyStored.then(() => (queue = queue.then(stored)));

  self.addEventListener("message", ({ data }: MessageEvent<Message>) => {
    if (data[0] !== "key" && data[0] !== "stored") queue = queue.then(() => handle(data));
  });

  reply(["ready", undefined, undefined]);
};

// Effect's client takes a failed start for a ready worker, so its queries would wait forever.
// Instead each one fails with the reason the database didn't open.
const refuse = (reason: Failure) => {
  self.addEventListener("message", ({ data }: MessageEvent<Message>) => {
    const [id] = data;

    if (id === "key" || id === "stored") return;

    if (id === "close") {
      reply(["closed"]);
      self.close();
    } else {
      reply([id, reason, undefined]);
    }
  });

  reply(["ready", reason, undefined]);
};

open().then(
  (opened) => ("failure" in opened ? refuse(opened.failure) : serve(opened)),
  (cause: unknown) => refuse(failure(cause)),
);

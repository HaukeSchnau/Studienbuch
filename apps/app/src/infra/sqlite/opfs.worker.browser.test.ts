import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { Keychain } from "../keychain/Keychain.ts";
import { layer as keychain } from "../keychain/platform.ts";
import { layer as open, remove } from "./database.ts";

const device = "at-rest";

const location = (name: string, on = device) => ({ device: on, name, memory: false });

/** The keychain's name for a database's key (database.web.ts). */
const keyName = (name: string, on = device) => `${on}.${name}`;

const text = new TextEncoder();

const contains = (file: Uint8Array, needle: string) => {
  const bytes = text.encode(needle);

  return file.some((_, at) => bytes.every((byte, offset) => file[at + offset] === byte));
};

/** Whether any file in the database's OPFS directory shows `needle` to someone without the key. */
const readable = (name: string, needle: string, on = device) =>
  Effect.promise(async () => {
    const root = await navigator.storage.getDirectory();
    const studienbuch = await root.getDirectoryHandle("studienbuch");
    const directory = await (await studienbuch.getDirectoryHandle(on)).getDirectoryHandle(name);

    for await (const handle of directory.values()) {
      if (handle.kind !== "file") continue;

      const file = await handle.getFile();

      if (contains(new Uint8Array(await file.arrayBuffer()), needle)) return true;
    }

    return false;
  });

/** Runs SQL on the database as builds before M5.9 left it, unencrypted (earlier-build.worker.ts). */
const earlierBuild = (name: string, sql: string) =>
  Effect.acquireUseRelease(
    Effect.sync(
      () =>
        new Worker(new URL("./earlier-build.worker.ts", import.meta.url), {
          type: "module",
          name: `studienbuch/${device}/${name}`,
        }),
    ),
    (worker) =>
      Effect.callback<void>((resume) => {
        worker.addEventListener("message", () => resume(Effect.void), { once: true });
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker takes no target origin
        worker.postMessage(sql);
      }),
    (worker) => Effect.sync(() => worker.terminate()),
  );

type Rows = ReadonlyArray<ReadonlyArray<unknown>>;

/** Runs SQL on a kept database with PowerSync's build of wa-sqlite (powersync-build.worker.ts). */
const powerSyncBuild = (name: string, sql: string) =>
  Effect.flatMap(
    Effect.flatMap(Keychain.storedDatabaseKey(keyName(name)), Effect.fromOption),
    (key) =>
      Effect.acquireUseRelease(
        Effect.sync(
          () =>
            new Worker(new URL("./powersync-build.worker.ts", import.meta.url), {
              type: "module",
              name: `studienbuch/${device}/${name}`,
            }),
        ),
        (worker) =>
          Effect.callback<Rows, string>((resume) => {
            worker.addEventListener(
              "message",
              ({ data }: MessageEvent<{ rows: Rows } | { failure: string }>) =>
                resume("rows" in data ? Effect.succeed(data.rows) : Effect.fail(data.failure)),
              { once: true },
            );
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker takes no target origin
            worker.postMessage([key, sql]);
          }),
        (worker) => Effect.sync(() => worker.terminate()),
      ),
  );

const query = <A extends object>(
  name: string,
  sql: (client: SqlClient.SqlClient) => Effect.Effect<ReadonlyArray<A>, SqlError.SqlError>,
  on = device,
) => Effect.flatMap(SqlClient.SqlClient, sql).pipe(Effect.provide(open(location(name, on))));

const homework = (name: string) =>
  query(
    name,
    (sql) =>
      sql<{
        readonly id: string;
        readonly title: string;
      }>`select id, title from homework order by id`,
  );

describe("a kept database in a browser", () => {
  it.effect(
    "shows no row and no SQLite header without its key, opens with it, and goes with it",
    () =>
      Effect.gen(function* () {
        const name = "plain-visit";

        yield* query(name, (sql) => sql`create table homework (id text primary key, title text)`);
        yield* query(
          name,
          (sql) => sql`insert into homework values ('h1', 'Hausaufgabe Bruchrechnung')`,
        );

        assert.deepStrictEqual(
          {
            row: yield* readable(name, "Bruchrechnung"),
            header: yield* readable(name, "SQLite format 3"),
            rows: yield* homework(name),
          },
          { row: false, header: false, rows: [{ id: "h1", title: "Hausaufgabe Bruchrechnung" }] },
        );

        yield* remove(location(name));

        assert.isTrue(Option.isNone(yield* Keychain.storedDatabaseKey(keyName(name))));
      }).pipe(Effect.provide(keychain)),
  );

  // Builds since M5.9 encrypted with PowerSync's build of wa-sqlite, and packages/sqlite-wasm is
  // the same release without PowerSync's extension. Each opens what the other wrote: enough rows for
  // many pages, and a WAL each close checkpoints.
  const many = `with recursive n (i) as (select 1 union all select i + 1 from n where i < 2000)
    insert into homework select 'h' || i, 'Hausaufgabe ' || i from n`;

  it.effect("opens a database that PowerSync's build wrote", () =>
    Effect.gen(function* () {
      const name = "written-by-powersync";

      yield* Keychain.storeDatabaseKey(keyName(name), Keychain.newDatabaseKey());
      yield* powerSyncBuild(
        name,
        `create table homework (id text primary key, title text); ${many}`,
      );

      assert.deepStrictEqual(
        {
          header: yield* readable(name, "SQLite format 3"),
          ours: yield* query(
            name,
            (sql) => sql`select count(*) as rows, sum(length(title)) as length from homework`,
          ),
        },
        { header: false, ours: [{ rows: 2000, length: 30_893 }] },
      );
    }).pipe(Effect.provide(keychain)),
  );

  it.effect("writes a database that PowerSync's build opens", () =>
    Effect.gen(function* () {
      const name = "read-by-powersync";

      yield* query(name, (sql) => sql`create table homework (id text primary key, title text)`);
      yield* query(name, (sql) => sql.unsafe(many));

      assert.deepStrictEqual(
        yield* powerSyncBuild(name, "select count(*), sum(length(title)) from homework"),
        [[2000, 30_893]],
      );
    }).pipe(Effect.provide(keychain)),
  );

  // What an earlier build left holds the device's unsent changes, so it moves over, then goes. The
  // states besides "nothing yet" are those a crash leaves: a copy that never committed, and one
  // that committed before the plaintext went. An older build that ran once more leaves the last.
  const earlier = `create table homework (id text primary key, title text);
    create index homework_title on homework (title);
    create view titles as select title from homework;
    create table outbox (id integer primary key autoincrement, name text);
    insert into homework values ('h1', 'Hausaufgabe Bruchrechnung'), ('h2', 'Vokabeln');
    insert into outbox (name) values ('first'), ('second'), ('third');
    delete from outbox where id = 3;
    pragma user_version = 9;`;

  it.effect.each([
    ["nothing encrypted yet", "earlier-only", ""],
    ["an encrypted database the copy left empty", "earlier-empty-copy", "pragma user_version"],
    [
      "an encrypted database that holds the copy",
      "earlier-whole-copy",
      "create table homework (id text primary key, title text); insert into homework values ('h9', 'Kopie')",
    ],
  ] as const)("moves an earlier build's database over once, from %s", ([, name, before]) =>
    Effect.gen(function* () {
      if (before !== "") yield* query(name, (sql) => sql.unsafe(before));
      yield* earlierBuild(name, earlier);

      const copied = before.startsWith("create")
        ? [{ id: "h9", title: "Kopie" }]
        : [
            { id: "h1", title: "Hausaufgabe Bruchrechnung" },
            { id: "h2", title: "Vokabeln" },
          ];

      const first = yield* homework(name);
      const plaintext = yield* readable(name, "Bruchrechnung");

      // Opened again, it copies nothing a second time.
      assert.deepStrictEqual(
        { first, plaintext, again: yield* homework(name) },
        { first: copied, plaintext: false, again: copied },
      );

      if (before.startsWith("create")) return;

      assert.deepStrictEqual(
        {
          titles: yield* query(name, (sql) => sql`select title from titles order by title`),
          next: yield* query(
            name,
            (sql) => sql`insert into outbox (name) values ('next') returning id`,
          ),
          version: yield* query(name, (sql) => sql`pragma user_version`),
          index: yield* query(
            name,
            (sql) => sql`select name from sqlite_schema where type = 'index' and sql is not null`,
          ),
        },
        {
          titles: [{ title: "Hausaufgabe Bruchrechnung" }, { title: "Vokabeln" }],
          next: [{ id: 4 }],
          version: [{ user_version: 9 }],
          index: [{ name: "homework_title" }],
        },
      );
    }).pipe(Effect.provide(keychain)),
  );

  // A copy under a key that never got stored can't be read back.
  it.effect("keeps an earlier build's database while a new key can't be stored", () =>
    Effect.gen(function* () {
      const name = "earlier-key-refused";

      yield* earlierBuild(name, earlier);

      const refusing = Layer.effect(Keychain.Store)(
        Effect.map(Keychain.Store, (store) =>
          Keychain.Store.of({
            ...store,
            set: (entry, value) =>
              entry.startsWith("database.")
                ? Effect.fail(Keychain.Unavailable.make({ operation: "set", cause: "refused" }))
                : store.set(entry, value),
          }),
        ),
      );

      const refused = yield* Effect.flip(homework(name).pipe(Effect.provide(refusing)));

      assert.deepStrictEqual(
        {
          refused: refused._tag,
          plaintext: yield* readable(name, "Bruchrechnung"),
          rows: yield* homework(name),
          after: yield* readable(name, "Bruchrechnung"),
        },
        {
          refused: "Keychain.Unavailable",
          plaintext: true,
          rows: [
            { id: "h1", title: "Hausaufgabe Bruchrechnung" },
            { id: "h2", title: "Vokabeln" },
          ],
          after: false,
        },
      );
    }).pipe(Effect.provide(keychain)),
  );

  // The first start makes the database's files one by one, and the tab can close between two.
  it.effect("opens after a first start that ended with one file made", () =>
    Effect.gen(function* () {
      const name = "cut-short";

      yield* Effect.promise(async () => {
        let directory = await navigator.storage.getDirectory();

        for (const part of ["studienbuch", device, name]) {
          directory = await directory.getDirectoryHandle(part, { create: true });
        }

        await directory.getFileHandle("first", { create: true });
      });

      yield* query(name, (sql) => sql`create table homework (id text primary key, title text)`);
      yield* query(name, (sql) => sql`insert into homework values ('h1', 'Vokabeln')`);

      assert.deepStrictEqual(yield* homework(name), [{ id: "h1", title: "Vokabeln" }]);
    }).pipe(Effect.provide(keychain)),
  );

  // The browser cleared IndexedDB, and with it the key, but kept OPFS.
  it.effect("starts clean when its key is gone", () =>
    Effect.gen(function* () {
      const name = "key-gone";

      yield* query(name, (sql) => sql`create table homework (id text primary key, title text)`);
      yield* Keychain.forgetDatabaseKey(keyName(name));

      assert.deepStrictEqual(yield* query(name, (sql) => sql`select name from sqlite_schema`), []);
    }).pipe(Effect.provide(keychain)),
  );

  // A key that stops opening its file is a bug to fix, and the file holds unsent changes.
  it.effect("keeps the file when its stored key doesn't open it", () =>
    Effect.gen(function* () {
      const name = "key-wrong";

      yield* query(name, (sql) => sql`create table homework (id text primary key, title text)`);
      yield* query(name, (sql) => sql`insert into homework values ('h1', 'Vokabeln')`);

      const right = yield* Effect.flatMap(
        Keychain.storedDatabaseKey(keyName(name)),
        Effect.fromOption,
      );

      yield* Keychain.storeDatabaseKey(keyName(name), Keychain.newDatabaseKey());

      const refused = yield* Effect.flip(homework(name));

      yield* Keychain.storeDatabaseKey(keyName(name), right);

      assert.deepStrictEqual(
        { refused: refused._tag, rows: yield* homework(name) },
        { refused: "SqlError", rows: [{ id: "h1", title: "Vokabeln" }] },
      );
    }).pipe(Effect.provide(keychain)),
  );

  // Virtual devices share the keychain, and `diagnostics` exists on each of them.
  it.effect("keeps a key per device for databases of one name", () =>
    Effect.gen(function* () {
      const name = "same-name";

      for (const on of ["at-rest-a", "at-rest-b"]) {
        yield* query(
          name,
          (sql) => sql`create table homework (id text primary key, title text)`,
          on,
        );
        yield* query(name, (sql) => sql`insert into homework values (${on}, 'x')`, on);
      }

      yield* remove(location(name, "at-rest-a"));

      assert.deepStrictEqual(
        yield* query(name, (sql) => sql`select id from homework`, "at-rest-b"),
        [{ id: "at-rest-b" }],
      );
    }).pipe(Effect.provide(keychain)),
  );
});

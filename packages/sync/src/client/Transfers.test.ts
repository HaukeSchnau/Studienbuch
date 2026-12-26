import { assert, describe, it } from "@effect/vitest";
import { SealedBlob } from "@stu/e2ee";
import { NobleCrypto } from "@stu/e2ee/testing";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Refusal } from "../protocol/Refusal.ts";
import { BlobCache } from "./BlobCache.ts";
import { Devices } from "./fixture/Devices.ts";
import { Outbox } from "./Outbox.ts";
import { Ports } from "./Ports.ts";
import { Transfers } from "./Transfers.ts";

const photo = (text: string) => SealedBlob.seal(new TextEncoder().encode(text)).pipe(Effect.orDie);

/** A row the last pull opened, whose `attachments` are `files`, in place of an older version. */
const row = Effect.fnUntraced(function* (id: string, files: string, version = 1) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`delete from base_row where id = ${id}`;
  yield* sql`delete from sync_sealed_row where id = ${id}`;
  yield* Devices.baseRow("nb-lena", "Note", id, `{"attachments":${files},"title":"T"}`);
  yield* sql`
    insert into sync_sealed_row (space, id, version, tbl) values ('nb-lena', ${id}, 1, 'Note')
  `;
  yield* sql`update base_row set version = ${version} where id = ${id}`;
});

const named = (...hashes: ReadonlyArray<string>) =>
  `[${hashes.map((hash) => `{"blob":"${hash}"}`).join(",")}]`;

/** A waiting command, made at 7, whose row names the blob. */
const queued = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;
  const data = `{"attachments":${named(hash)}}`;

  yield* sql`
    insert into sync_outbox (mutation_id, name, version, args, at, mode, writes)
    values (1, 'note.rename', 1, '{}', 7, 'Seal',
      json_array(json_object('space', 'nb-lena', 'data', ${data})))
  `;
});

/** A server that has `blobs`, logs each call and fails the ones `fail` says to. */
const server = (blobs: ReadonlyMap<string, Uint8Array>, log: Array<string>) => {
  let failing = 0;

  const call = <A>(what: string, answer: A) =>
    Effect.suspend(() => {
      log.push(what);

      if (failing === 0) return Effect.succeed(answer);
      failing -= 1;

      return Effect.fail(Ports.TransferFailed.make({ reason: "unreachable" }));
    });

  const remote: Ports.BlobRemote = {
    upload: (hash) => call(`up ${hash.slice(0, 4)}`, undefined),
    download: (hash) => call(`down ${hash.slice(0, 4)}`, Option.fromNullishOr(blobs.get(hash))),
  };

  return { remote, fail: (times: number) => void (failing = times) };
};

const device = (changes: Partial<Transfers.Device> = {}): Transfers.Device => ({
  downloads: "all",
  quiet: Effect.void,
  uploaded: BlobCache.uploaded,
  refused: () => Effect.void,
  arrived: Effect.void,
  ...changes,
});

const on = (driver: Devices.Driver) =>
  Layer.merge(Devices.database(driver), NobleCrypto.layer("transfers"));

const provided = on("sqlite-node");

/** Runs until it waits for its first wakeup, so none a test gives is lost. */
const start = Effect.forkScoped({ startImmediately: true });

const holds = (hash: string) => Effect.map(BlobCache.read(hash), Option.isSome);

describe("Transfers", () => {
  it.effect(
    "waits for a round, then brings every named blob it lacks, and keeps only real ones",
    () =>
      Effect.gen(function* () {
        const [first, second, wrong, gone] = [
          yield* photo("first"),
          yield* photo("second"),
          yield* photo("wrong"),
          yield* photo("gone"),
        ];

        const log: Array<string> = [];

        const { remote } = server(
          new Map([
            [first.hash, first.ct],
            [second.hash, second.ct],
            [wrong.hash, second.ct],
          ]),
          log,
        );

        yield* row("a", named(first.hash, second.hash));
        // Whatever a newer app put here, it names no blob this build could fetch.
        yield* row("b", `["text",{"blob":7},{"blob":"../../api"},{"other":1}]`);
        yield* row("c", named(wrong.hash, gone.hash));

        const transfers = yield* Transfers.make(device());
        yield* start(transfers.run(remote));
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(log, []);

        yield* transfers.wake;
        yield* TestClock.adjust(0);

        assert.deepStrictEqual(
          [...log].sort(),
          [first, second, wrong, gone].map(({ hash }) => `down ${hash.slice(0, 4)}`).sort(),
        );
        assert.deepStrictEqual(
          [yield* holds(first.hash), yield* holds(second.hash), yield* holds(wrong.hash)],
          [true, true, false],
        );
        assert.deepStrictEqual(
          [first, wrong, gone].map(({ hash }) => transfers.isMissing(hash)),
          [false, true, true],
        );

        // A blob the server hasn't got isn't asked for again on this connection.
        yield* transfers.wake;
        yield* TestClock.adjust("1 hour");
        assert.strictEqual(log.length, 4);
      }).pipe(Effect.scoped, Effect.provide(provided)),
  );

  // An entry deleted on the server a moment before the download, and taken back since.
  it.effect("asks again for a blob the server had none of once a newer row names it", () =>
    Effect.gen(function* () {
      const { hash, ct } = yield* photo("back");
      const blobs = new Map<string, Uint8Array>();
      const log: Array<string> = [];
      yield* row("a", named(hash));

      const transfers = yield* Transfers.make(device());
      yield* start(transfers.run(server(blobs, log).remote));
      yield* transfers.wake;
      yield* TestClock.adjust(0);
      assert.isTrue(transfers.isMissing(hash));

      blobs.set(hash, ct);
      yield* row("a", named(hash), 2);
      yield* transfers.wake;
      yield* TestClock.adjust(0);
      assert.deepStrictEqual([yield* holds(hash), transfers.isMissing(hash)], [true, false]);
    }).pipe(Effect.scoped, Effect.provide(provided)),
  );

  it.effect("starts no download while a round runs", () =>
    Effect.gen(function* () {
      const { hash, ct } = yield* photo("board");
      const log: Array<string> = [];
      const over = yield* Deferred.make<void>();
      const { remote } = server(new Map([[hash, ct]]), log);
      yield* row("a", named(hash));

      const transfers = yield* Transfers.make(device({ quiet: Deferred.await(over) }));
      yield* start(transfers.run(remote));
      yield* transfers.wake;
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(log, []);

      yield* Deferred.succeed(over, undefined);
      yield* TestClock.adjust(0);
      assert.isTrue(yield* holds(hash));
    }).pipe(Effect.scoped, Effect.provide(provided)),
  );

  it.effect("tries again after a failure, without a new wakeup", () =>
    Effect.gen(function* () {
      const { hash, ct } = yield* photo("board");
      const log: Array<string> = [];
      const { remote, fail } = server(new Map([[hash, ct]]), log);
      yield* row("a", named(hash));
      fail(3);

      const transfers = yield* Transfers.make(device());
      yield* start(transfers.run(remote));
      yield* transfers.wake;
      yield* TestClock.adjust("10 seconds");

      assert.strictEqual(log.length, 4);
      assert.isTrue(yield* holds(hash));
    }).pipe(Effect.scoped, Effect.provide(provided)),
  );

  it.effect("an upload the server refuses for its space lets its command go, to be refused", () =>
    Effect.gen(function* () {
      const { hash, ct } = yield* photo("board");
      yield* BlobCache.keep({ hash, ct }, "made");
      yield* queued(hash);
      const waits = Effect.map(BlobCache.nextUpload, Option.isSome);
      assert.isTrue(yield* waits);

      const transfers = yield* Transfers.make(device());
      yield* start(
        transfers.run({
          upload: () => Effect.fail(Ports.TransferFailed.make({ reason: "not-member" })),
          download: () => Effect.succeedNone,
        }),
      );
      yield* transfers.wake;
      yield* TestClock.adjust(0);
      assert.isFalse(yield* waits);
    }).pipe(Effect.scoped, Effect.provide(provided)),
  );

  // After a restore of the server that lost the photo, a new title is the first to name it again.
  it.effect("only the command that brought a photo is undone with it, not a text beside it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { hash } = yield* photo("board");
      const draft = (data: string) => JSON.stringify([{ space: "nb-lena", id: "n1", data }]);

      const refusedAs = Effect.fnUntraced(function* (args: string) {
        yield* sql`delete from sync_outbox`;

        for (const [mutationId, data] of [`{"attachments":${named(hash)}}`, "{}"].entries()) {
          yield* sql`
            insert into sync_outbox (mutation_id, name, version, args, at, mode, writes)
            values (${mutationId + 1}, 'note.any', 1, ${args}, 7, 'Seal', ${draft(data)})
          `;
        }

        yield* BlobCache.refuse(hash, { _tag: Refusal.BlobQuotaFull.make()._tag }, false);

        const [first] = yield* sql<{ readonly refused: string }>`
          select refused from sync_outbox where mutation_id = 1
        `;

        return first?.refused;
      });

      assert.include(yield* refusedAs(`{"photo":{"blob":"${hash}"}}`), Outbox.undone);
      assert.notInclude(yield* refusedAs(`{"title":"Tafelbild"}`), Outbox.undone);
    }).pipe(Effect.provide(provided)),
  );

  // The longest wait after a failure is 5 minutes.
  it.effect(
    "a photo goes up within 5 minutes once the server takes it, however long it failed",
    () =>
      Effect.gen(function* () {
        const { hash, ct } = yield* photo("board");
        const log: Array<string> = [];
        const { remote, fail } = server(new Map(), log);
        yield* BlobCache.keep({ hash, ct }, "made");
        yield* queued(hash);
        const failures = 20;
        fail(failures);

        const transfers = yield* Transfers.make(device());
        yield* start(transfers.run(remote));
        yield* transfers.wake;

        while (log.length < failures) yield* TestClock.adjust("1 second");
        yield* TestClock.adjust("5 minutes");
        assert.strictEqual(log.length, failures + 1);
        assert.isTrue(Option.isNone(yield* BlobCache.nextUpload));
      }).pipe(
        Effect.scoped,
        Effect.provide(provided),
        // Every wait is the longest.
        Effect.provideService(Random.Random, {
          nextDoubleUnsafe: () => 1,
          nextIntUnsafe: () => Number.MAX_SAFE_INTEGER,
        }),
      ),
  );

  it.effect("on a public computer brings only the blobs a screen opens", () =>
    Effect.gen(function* () {
      const [shown, other] = [yield* photo("shown"), yield* photo("other")];
      const log: Array<string> = [];

      const { remote } = server(new Map([shown, other].map(({ hash, ct }) => [hash, ct])), log);

      yield* row("a", named(other.hash, shown.hash));

      const transfers = yield* Transfers.make(device({ downloads: "opened" }));
      yield* start(transfers.run(remote));
      yield* transfers.wake;
      yield* TestClock.adjust(0);
      assert.deepStrictEqual(log, []);

      yield* transfers.ask(shown.hash);
      yield* TestClock.adjust(0);
      assert.deepStrictEqual([yield* holds(shown.hash), yield* holds(other.hash)], [true, false]);

      // A command that keeps the photo has nothing to upload.
      yield* queued(shown.hash);
      assert.isTrue(Option.isNone(yield* BlobCache.nextUpload));

      // Once the server lost it, it goes up again for the command's space, as of the command's time.
      yield* BlobCache.missing([shown.hash]);
      const again = yield* Effect.flatMap(BlobCache.nextUpload, Effect.fromOption);
      assert.deepStrictEqual(again.from, { space: "nb-lena", at: DateTime.makeUnsafe(7) });
    }).pipe(Effect.scoped, Effect.provide(provided)),
  );

  it.effect("a device that only reads drops a removed photo a week after its last command", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { hash, ct } = yield* photo("removed elsewhere");
      yield* Outbox.start("client-a");
      yield* BlobCache.keep({ hash, ct }, "made");

      yield* sql`
        insert into sync_settled_command (mutation_id, name, version, args, at, mode, settled_at)
        values (1, 'note.attach', 1, ${`{"photo":"${hash}"}`}, 0, 'Seal', 0)
      `;

      const pullAt = (now: number) =>
        Effect.andThen(Outbox.settle(0, [], now, new Set()), BlobCache.sweep);

      yield* pullAt(Outbox.keepSettledFor);
      assert.isTrue(yield* holds(hash));
      yield* pullAt(Outbox.keepSettledFor + 1);
      assert.isFalse(yield* holds(hash));
    }).pipe(Effect.provide(provided)),
  );

  it.effect.each(Devices.drivers)("keeps a photo's bytes in %s as they came", (driver) =>
    Effect.gen(function* () {
      const { hash, key, ct } = yield* photo("board");
      yield* BlobCache.keep({ hash, ct }, "downloaded");
      const kept = yield* Effect.flatMap(BlobCache.read(hash), Effect.fromOption);

      assert.deepStrictEqual(yield* SealedBlob.open(key, kept), new TextEncoder().encode("board"));
    }).pipe(Effect.provide(on(driver))),
  );
});

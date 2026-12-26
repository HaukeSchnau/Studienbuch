import { describe, expect, layer } from "@effect/vitest";
import { Notebook, School, Studienbuch } from "@stu/core";
import { CryptoSuite, SealedBlob, SealedRow } from "@stu/e2ee";
import { Command, type Protocol } from "@stu/sync";
import { Blobs, Ports, Push, Spaces, SyncServer } from "@stu/sync/server";
import { MemoryBucket, Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import { ImportTesting } from "../import/ImportTesting.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { BlobJob } from "./BlobJob.ts";

/** No account here has keys, so every space's epoch 0 is open from the start. */
const noKeys = Layer.succeed(
  Ports.AccountKeys,
  Ports.AccountKeys.of({
    newest: () => Effect.succeedNone,
    renewing: () => Effect.succeed(false),
  }),
);

/** Every account may store photos. */
const quota = Layer.succeed(
  Ports.BlobQuota,
  Ports.BlobQuota.of({ bytesOf: () => Blobs.quotaBytes }),
);

const server = Push.layer(Studienbuch.schema.contract).pipe(
  Layer.provideMerge(SyncServer.writers(Studienbuch.schema)),
  Layer.provideMerge(
    Layer.mergeAll(noKeys, Deletion.accounts, MemoryBucket.layer, quota, CryptoSuite.layer),
  ),
  Layer.provideMerge(DatabaseTesting.serving),
  Layer.provideMerge(SchoolTesting.database),
  Layer.merge(ImportTesting.clock),
);

const start = DateTime.makeUnsafe("2027-02-01T00:00:00Z");
const after = (hours: number) => DateTime.addDuration(start, Duration.hours(hours));

/** A student with a notebook, and a phone whose commands each name the photos an entry keeps. */
const student = Effect.fnUntraced(function* (name: string) {
  const sql = yield* SqlClient.SqlClient;
  const spaces = yield* Spaces.Service;
  const service = yield* Push.Service;
  const notebook = `${name}-notebook`;
  yield* SchoolTesting.account(name);
  yield* spaces.create(notebook, Notebook.Space);
  yield* spaces.addMember(notebook, name, "owner");
  yield* sql`update space set key_epoch = 0 where id = ${notebook}`;

  /** Sends command `mutationId`, on the entry as command `on` left it, made `at` and sent `sent`. */
  const push = (
    mutationId: number,
    on: number | null,
    blobs: ReadonlyArray<string>,
    at: DateTime.Utc,
    sent = at,
  ) =>
    Effect.map(
      service.push(name, {
        clientId: `${name}-phone`,
        syncEpoch: null,
        contract: Studienbuch.schema.contract,
        commands: [
          Command.Seal.make({
            mutationId,
            at,
            writes: [
              {
                space: notebook,
                id: "entry",
                base:
                  on === null
                    ? Command.Absent.make({})
                    : Command.AfterMutation.make({ mutationId: on }),
                envelope: SealedRow.Envelope.make({
                  format: SealedRow.format,
                  suite: CryptoSuite.id,
                  keyEpoch: 0,
                  author: name,
                  blobs,
                }),
                ct: new Uint8Array(64),
              },
            ],
            boxes: [],
            links: [],
          }),
        ],
      }),
      ({ outcomes }): Protocol.Outcome["_tag"] | undefined => outcomes[0]?._tag,
    ).pipe(ImportTesting.at(sent));

  return { notebook, push };
});

const photograph = Effect.fnUntraced(function* (name: string) {
  const { hash, ct } = yield* SealedBlob.seal(new TextEncoder().encode(name)).pipe(Effect.orDie);
  yield* Effect.orDie(Blobs.put(name, hash, ct, { space: `${name}-notebook`, at: start })).pipe(
    ImportTesting.at(start),
  );

  return { hash, ct };
});

/** Runs the job's hourly slots from hour `from` on, and answers in which hour the photo was gone. */
const goneAfter = Effect.fnUntraced(function* (hash: string, from: number, fails = 0) {
  const bucket = yield* MemoryBucket.Service;

  for (let hour = from; hour < from + 24 * 60; hour++) {
    bucket.down = hour >= 24 * 32 && hour < 24 * 32 + fails;
    yield* BlobJob.runDue.pipe(ImportTesting.at(DateTime.add(after(hour), { minutes: 30 })));
    bucket.down = false;

    if (!bucket.objects.has(hash)) return hour + 0.5;
  }

  return Number.POSITIVE_INFINITY;
});

/** A server that has just switched photos on. */
const fresh = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql`delete from job_run where name = 'blobs'`.pipe(
    Effect.andThen(Metric.update(BlobJob.lastSuccess, 0)),
    Effect.orDie,
  ),
);

/** The tables a restore brings back that say which photos live. */
const tables = ["sync_row", "sync_client", "command_log", "blob", "job_run"] as const;

const backUp = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.forEach(
    tables,
    (table) =>
      sql
        .unsafe(`drop table if exists backup_${table}`)
        .pipe(Effect.andThen(sql.unsafe(`create table backup_${table} as table ${table}`))),
    { concurrency: 1, discard: true },
  ).pipe(Effect.orDie),
);

const restore = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.orDie(
    Effect.andThen(
      sql.unsafe(`truncate ${tables.join(", ")} cascade`),
      Effect.forEach(
        ["sync_client", "sync_row", "command_log", "blob", "job_run"],
        (table) => sql.unsafe(`insert into ${table} select * from backup_${table}`),
        { concurrency: 1, discard: true },
      ),
    ),
  ),
);

/** The notice: "spätestens 35 Tage danach". */
const promised = 35 * 24;

describe.skipIf(Postgres18.socket === null)("BlobJob on PostgreSQL 18", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect("a photo removed in the app is gone from the bucket within 33 days and an hour", () =>
      Effect.gen(function* () {
        const { push } = yield* student("ida");
        const { hash } = yield* photograph("ida");
        yield* fresh;
        yield* push(1, null, [hash], start);

        // The worst moment: just after a day's run looked. The next day's first slot is a day later.
        expect(yield* push(2, 1, [], DateTime.add(start, { minutes: 31 }))).toBe("Applied");
        const gone = yield* goneAfter(hash, 0);

        expect(gone).toBe(33 * 24 + 0.5);
        expect(gone).toBeLessThan(promised);
      }),
    );

    it.effect("a job that fails for 36 hours, when the alarm goes off, still leaves a day", () =>
      Effect.gen(function* () {
        const { push } = yield* student("jan");
        const { hash } = yield* photograph("jan");
        yield* fresh;
        yield* push(1, null, [hash], start);
        yield* push(2, 1, [], DateTime.add(start, { minutes: -1 }));
        const gone = yield* goneAfter(hash, 0, 36);

        expect([gone, promised - gone > 24]).toEqual([32 * 24 + 36.5, true]);
      }),
    );

    it.effect("a restore that takes the removal back doesn't start its time over", () =>
      Effect.gen(function* () {
        const { push } = yield* student("kim");
        const { hash } = yield* photograph("kim");
        yield* fresh;
        yield* push(1, null, [hash], start);
        yield* backUp;
        yield* push(2, 1, [], start);

        // Six days later the night before's backup comes back. The phone sends the removal again, as
        // it does for 7 days (ADR 0021), as made when it was made.
        yield* restore;
        expect(yield* push(2, 1, [], start, after(6 * 24))).toBe("Applied");
        const gone = yield* goneAfter(hash, 6 * 24);

        expect(gone).toBeLessThanOrEqual(33 * 24 + 0.5);
      }),
    );

    it.effect("a restore that takes the upload back deletes the photo by its upload's date", () =>
      Effect.gen(function* () {
        const { push } = yield* student("lou");
        yield* backUp;
        const { hash } = yield* photograph("lou");
        yield* fresh;
        yield* push(1, null, [hash], start);
        yield* restore;
        yield* fresh;

        // Nobody sends it again: the student deleted the account meanwhile.
        expect(yield* goneAfter(hash, 5 * 24)).toBeLessThanOrEqual(33 * 24 + 0.5);
      }),
    );

    it.effect("a restored backup's rows still find their photos, however old it is", () =>
      Effect.gen(function* () {
        const { push } = yield* student("mia");
        const { hash } = yield* photograph("mia");
        yield* fresh;
        yield* push(1, null, [hash], start);
        yield* backUp;
        yield* push(2, 1, [], start);

        // fleet forgets a backup in the first nightly run after 30 days.
        const oldest = 31 * 24;
        const gone = yield* goneAfter(hash, 0);

        expect(gone).toBeGreaterThan(oldest);
      }),
    );

    it.effect("a deleted account leaves its photos at once and their files within 35 days", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const school = School.Id.make("photo-school");
        const { push, notebook } = yield* student("nour");
        const { hash } = yield* photograph("nour");
        // Uploaded, and its command never came.
        const waiting = yield* photograph("nour");
        yield* fresh;
        yield* push(1, null, [hash], start);

        yield* (yield* Spaces.Service).create(school, School.Space);
        yield* sql`
          insert into school_access (school_id, account_id, notebook_id)
          values (${school}, 'nour', ${notebook})
        `;

        const owners = sql<{ readonly account: string | null }>`
          select account_id as account from blob where hash = any(${[hash, waiting.hash]}::text[])
        `;

        expect((yield* owners).map(({ account }) => account)).toEqual(["nour", "nour"]);
        yield* Deletion.run("nour", { listed: true }).pipe(
          Effect.provide(Deletion.ended),
          ImportTesting.at(start),
        );
        expect((yield* owners).map(({ account }) => account)).toEqual([null, null]);
        expect(yield* goneAfter(hash, 0)).toBeLessThan(promised);
      }),
    );

    it.effect("exports its last success, and before the first when photos were switched on", () =>
      Effect.gen(function* () {
        const bucket = yield* MemoryBucket.Service;
        const sql = yield* SqlClient.SqlClient;
        yield* fresh;
        const shown = Effect.map(Metric.value(BlobJob.lastSuccess), ({ value }) => value);
        const seconds = (hours: number) => DateTime.toEpochMillis(after(hours)) / 1000;

        const at = (hours: number, run: typeof BlobJob.runDue | typeof BlobJob.restate) =>
          Effect.andThen(run.pipe(ImportTesting.at(after(hours))), shown);

        // Without a bucket the clock doesn't start: the server later switches photos on at hour 1.
        const off = Effect.provideService(BlobJob.runDue, Ports.BlobStore, Option.none());
        expect(yield* at(0, off)).toBe(0);

        // It never succeeds, and neither a database that won't record the start, nor one that does
        // again, nor a restart makes it look younger.
        bucket.down = true;
        yield* sql`alter table job_run add constraint broken check (name <> 'blobs')`;
        expect(yield* at(1, BlobJob.restate)).toBe(seconds(1));
        expect(yield* at(25, BlobJob.runDue)).toBe(seconds(1));
        yield* sql`alter table job_run drop constraint broken`;
        expect(yield* at(26, BlobJob.runDue)).toBe(seconds(1));
        yield* Metric.update(BlobJob.lastSuccess, 0);
        expect(yield* at(40, BlobJob.restate)).toBe(seconds(1));
        bucket.down = false;
        expect(yield* at(41, BlobJob.runDue)).toBe(seconds(41));
        expect(yield* at(42, BlobJob.runDue)).toBe(seconds(41));
      }),
    );
  });
});

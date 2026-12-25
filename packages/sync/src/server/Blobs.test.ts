import { describe, expect, layer } from "@effect/vitest";
import { SealedBlob } from "@stu/e2ee";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { Command } from "../protocol/Command.ts";
import type { Protocol } from "../protocol/Protocol.ts";
import { Fixture } from "../testing/Fixture.ts";
import { MemoryBucket } from "../testing/MemoryBucket.ts";
import { Postgres18 } from "../testing/Postgres18.ts";
import { Blobs } from "./Blobs.ts";
import { Ports } from "./Ports.ts";
import { Push } from "./Push.ts";
import { Spaces } from "./Spaces.ts";

const { contract } = Fixture.definition;

/** `days` after the test clock's start, which is when every upload here happens. */
const day = (days: number) => DateTime.makeUnsafe(days * 24 * 60 * 60 * 1000);

const photo = (text: string) => SealedBlob.seal(new TextEncoder().encode(text)).pipe(Effect.orDie);

type School = Effect.Success<ReturnType<typeof Fixture.school>>;

/** An upload for a command the student made in their notebook `at` a time. */
const uploadFor = (
  student: School["lena"],
  { hash, ct }: Pick<SealedBlob.Sealed, "hash" | "ct">,
  at = day(0),
) => Blobs.put(student.account, hash, ct, { space: student.notebook, at });

/** A device of one student: each `write` is its next command, on the row as the last one left it. */
const device = Effect.fnUntraced(function* (student: School["lena"], clientId: string) {
  const service = yield* Push.Service;
  let next = 1;
  let sent: Command.Seal | undefined;
  const written = new Map<string, number>();

  const push = (command: Command.Seal) => {
    sent = command;

    return Effect.map(
      service.push(student.account, {
        clientId,
        syncEpoch: null,
        contract,
        commands: [command],
      }),
      ({ outcomes }) => outcomes[0],
    );
  };

  /** Sends the next command, and moves on only when the server took it. */
  const send = Effect.fnUntraced(function* (
    row: string,
    content: "row" | "nothing",
    blobs?: ReadonlyArray<string>,
    at = day(0),
  ) {
    const last = written.get(row);

    const command = Command.Seal.make({
      mutationId: next,
      at,
      writes: [
        {
          space: student.notebook,
          id: row,
          base:
            last === undefined
              ? Command.Absent.make({})
              : Command.AfterMutation.make({ mutationId: last }),
          envelope: Fixture.envelope(student.account, 0, undefined, undefined, blobs),
          ct: content === "row" ? new Uint8Array(32) : null,
        },
      ],
      boxes: [],
      links: [],
    });

    const outcome = yield* push(command);

    if (outcome?._tag === "Applied") {
      written.set(row, next);
      next += 1;
    }

    return outcome;
  });

  const box = yield* Fixture.keyBox(student.notebook, student.account);

  yield* push(
    Command.Seal.make({ mutationId: next++, at: day(0), writes: [], boxes: [box], links: [] }),
  );

  return {
    write: (row: string, blobs?: ReadonlyArray<string>, at?: DateTime.Utc) =>
      send(row, "row", blobs, at),
    remove: (row: string, at?: DateTime.Utc) => send(row, "nothing", undefined, at),
    /** Sends the last command once more, its row listing `blobs`. */
    again: (blobs?: ReadonlyArray<string>) =>
      sent === undefined
        ? Effect.undefined
        : push({
            ...sent,
            writes: sent.writes.map((write) => ({
              ...write,
              envelope: Fixture.envelope(student.account, 0, undefined, undefined, blobs),
            })),
          }),
  };
});

const tagOf = (outcome: Protocol.Outcome | undefined) =>
  outcome?._tag === "BlobsMissing" ? ["BlobsMissing", ...outcome.hashes] : [outcome?._tag];

/** The accounts and marks of a blob's rows. */
const rowsOf = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly account: string | null; readonly since: Date | null }>`
    select account_id as account, unreferenced_since as since from blob where hash = ${hash}
    order by account_id
  `;
});

const stored = (hash: string) =>
  Effect.map(MemoryBucket.Service, ({ objects }) => objects.has(hash));

const downloads = (account: string, hash: string) =>
  Effect.map(Blobs.get(account, hash), Option.isSome);

describe.skipIf(Postgres18.socket === null)("Blobs on PostgreSQL 18", () => {
  layer(Fixture.server)((it) => {
    it.effect(
      "an upload is refused for another hash, a length no device makes, a foreign notebook and a full quota",
      () =>
        Effect.gen(function* () {
          const { lena, tom } = yield* Fixture.school("upload");
          const sql = yield* SqlClient.SqlClient;
          const { hash, ct } = yield* photo("board");
          const other = yield* photo("worksheet");
          const short = ct.subarray(0, ct.length - 1);

          const put = (from: School["lena"], name: string, bytes: Uint8Array) =>
            uploadFor(from, { hash: name, ct: bytes }).pipe(
              Effect.as("stored"),
              Effect.catch(({ _tag }) => Effect.succeed(_tag)),
            );

          expect([
            yield* put(lena, other.hash, ct),
            yield* put(lena, yield* SealedBlob.hashOf(short), short),
            // As from a phone that doesn't know yet that its school left.
            yield* put({ ...tom, notebook: lena.notebook }, hash, ct),
            yield* stored(hash),
          ]).toEqual(["Blobs.NotTheBlob", "Blobs.NotTheBlob", "Blobs.NotMember", false]);

          // One blob of the whole quota, but for this one.
          yield* sql`
          insert into blob (hash, account_id, bytes)
          values ('full', ${lena.account}, ${Blobs.quotaBytes - ct.length})
        `;

          expect([
            yield* put(lena, hash, ct),
            // Sent again, it counts once.
            yield* put(lena, hash, ct),
            yield* put(lena, other.hash, other.ct),
            yield* stored(other.hash),
            yield* put(tom, other.hash, other.ct),
          ]).toEqual(["stored", "stored", "Blobs.QuotaFull", false, "stored"]);
        }),
    );

    it.effect("an account that may store nothing hears so for good, and still downloads", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("unlisted");
        const bucket = yield* MemoryBucket.Service;
        const phone = yield* device(lena, "unlisted-lena");
        const board = yield* photo("board");
        const worksheet = yield* photo("worksheet");

        const unlisted = (sealed: typeof board) =>
          uploadFor(lena, sealed).pipe(
            Effect.flip,
            Effect.map(({ _tag }) => _tag),
            Effect.provideService(Ports.BlobQuota, { bytesOf: () => 0 }),
          );

        yield* uploadFor(lena, board);
        yield* phone.write("a", [board.hash]);

        const refused = yield* unlisted(worksheet);

        // A device tries an unavailable bucket again, and its other changes would wait behind that.
        const withoutBucket = yield* unlisted(worksheet).pipe(
          Effect.provideService(Ports.BlobStore, Option.none()),
        );

        bucket.down = true;
        const whileDown = yield* unlisted(worksheet);
        bucket.down = false;

        expect([refused, withoutBucket, whileDown]).toEqual([
          "Blobs.QuotaFull",
          "Blobs.QuotaFull",
          "Blobs.QuotaFull",
        ]);
        expect([yield* stored(worksheet.hash), yield* rowsOf(worksheet.hash)]).toEqual([false, []]);
        expect(yield* downloads(lena.account, board.hash)).toBe(true);
      }),
    );

    it.effect("a row names a blob only once its account uploaded it, and the id stays unused", () =>
      Effect.gen(function* () {
        const { lena, tom } = yield* Fixture.school("name");
        const bucket = yield* MemoryBucket.Service;
        const phone = yield* device(lena, "name-lena");
        const toms = yield* device(tom, "name-tom");
        const { hash, ct } = yield* photo("board");
        const missing = ["BlobsMissing", hash];

        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(missing);
        yield* uploadFor(lena, { hash, ct });

        // Knowing the hash grants Tom nothing, neither a download nor a row that would.
        expect(tagOf(yield* toms.write("t", [hash]))).toEqual(missing);
        // Nobody downloads what no row names.
        expect(yield* downloads(lena.account, hash)).toBe(false);

        bucket.down = true;
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Retry"]);
        bucket.down = false;

        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Applied"]);
        expect([yield* downloads(lena.account, hash), yield* downloads(tom.account, hash)]).toEqual(
          [true, false],
        );

        // A restored database can hold a `blob` row whose object the bucket lost since.
        const object = bucket.objects.get(hash);
        bucket.objects.delete(hash);
        expect(tagOf(yield* phone.write("b", [hash]))).toEqual(missing);
        // The row that names it already changes without a look at the bucket.
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Applied"]);
        yield* uploadFor(lena, { hash, ct });
        expect(object?.ct).toEqual(ct);
        expect(tagOf(yield* phone.write("b", [hash]))).toEqual(["Applied"]);
      }),
    );

    it.effect("who can download a blob may name it in another row, without an upload", () =>
      Effect.gen(function* () {
        const { lena, tom } = yield* Fixture.school("share");
        const phone = yield* device(lena, "share-lena");
        const toms = yield* device(tom, "share-tom");
        const { hash, ct } = yield* photo("board");
        yield* uploadFor(lena, { hash, ct });
        yield* phone.write("a", [hash]);
        expect(tagOf(yield* toms.write("t", [hash]))).toEqual(["BlobsMissing", hash]);

        yield* (yield* Spaces.Service).addMember(lena.notebook, tom.account, "guest");
        expect(yield* downloads(tom.account, hash)).toBe(true);
        expect(tagOf(yield* toms.write("t", [hash]))).toEqual(["Applied"]);

        // Lena's row goes, and Tom's still names it.
        yield* phone.remove("a");
        expect((yield* rowsOf(hash)).map(({ since }) => since)).toEqual([null]);
        expect([yield* downloads(lena.account, hash), yield* downloads(tom.account, hash)]).toEqual(
          [false, true],
        );
      }),
    );

    it.effect("an envelope without a list keeps the row's, one with a list replaces it", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("list");
        const phone = yield* device(lena, "list-lena");
        const [first, second] = [yield* photo("one"), yield* photo("two")];

        for (const { hash, ct } of [first, second]) yield* uploadFor(lena, { hash, ct });

        const seen = Effect.all(
          [downloads(lena.account, first.hash), downloads(lena.account, second.hash)],
          { concurrency: 1 },
        );

        yield* phone.write("a", [first.hash, second.hash]);
        expect(yield* seen).toEqual([true, true]);

        // The app one release back changes the title. It can't see the photos and keeps their field.
        yield* phone.write("a");
        expect(yield* seen).toEqual([true, true]);

        yield* phone.write("a", [second.hash]);
        expect(yield* seen).toEqual([false, true]);

        yield* phone.write("a", []);
        expect(yield* seen).toEqual([false, false]);
      }),
    );

    it.effect("the command log ties no account to a photo", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("log");
        const sql = yield* SqlClient.SqlClient;
        const phone = yield* device(lena, "log-lena");
        const { hash, ct } = yield* photo("board");
        yield* uploadFor(lena, { hash, ct });
        yield* phone.write("a", [hash]);

        const logged = yield* sql<{ readonly detail: string }>`
          select detail::text as detail from command_log where client_id = 'log-lena'
        `;

        expect(logged.map(({ detail }) => detail.includes(hash))).toEqual([false, false]);
      }),
    );

    it.effect("a command sent again matches the one a release from before blobs took", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("again-listed");
        const phone = yield* device(lena, "again-listed");
        const { hash, ct } = yield* photo("board");
        yield* uploadFor(lena, { hash, ct });
        // That release drops the list, and logs the command without it.
        yield* phone.write("a");

        expect(tagOf(yield* phone.again([hash]))).toEqual(["Applied"]);
      }),
    );

    it.effect.each([
      { removedOn: 0, name: "at once" },
      // A device clock that runs ahead can't keep a photo longer.
      { removedOn: 90, name: "by a device whose clock runs 90 days ahead" },
    ])("a removal sent $name deletes the photo 32 days after it", ({ removedOn, name }) =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school(`time-${removedOn}`);
        const sql = yield* SqlClient.SqlClient;
        const phone = yield* device(lena, `time-${removedOn}`);
        const { hash, ct } = yield* photo(name);
        yield* uploadFor(lena, { hash, ct });
        yield* phone.write("a", [hash]);
        yield* phone.write("a", [], day(removedOn));

        expect(yield* downloads(lena.account, hash)).toBe(false);
        yield* Blobs.collect(day(31.9));
        expect(yield* stored(hash)).toBe(true);
        yield* Blobs.collect(day(32));
        expect(yield* stored(hash)).toBe(false);
        expect(yield* sql`select 1 from blob where hash = ${hash}`).toEqual([]);

        // A saved command that names it again needs a new upload, and then goes through.
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["BlobsMissing", hash]);
        yield* uploadFor(lena, { hash, ct });
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Applied"]);
      }),
    );

    it.effect("a name between two runs starts the time over, and an upload nobody names goes", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("again");
        const phone = yield* device(lena, "again-lena");
        const [kept, forgotten] = [yield* photo("kept"), yield* photo("forgotten")];

        for (const { hash, ct } of [kept, forgotten]) yield* uploadFor(lena, { hash, ct });
        yield* phone.write("a", [kept.hash]);
        yield* phone.write("a", []);
        yield* phone.write("b", [kept.hash]);
        yield* Blobs.collect(day(40));

        expect([yield* stored(kept.hash), yield* stored(forgotten.hash)]).toEqual([true, false]);
      }),
    );

    it.effect(
      "a mark that is wrong, or missing after a rollback, never deletes a named photo",
      () =>
        Effect.gen(function* () {
          const { lena } = yield* Fixture.school("marks");
          const sql = yield* SqlClient.SqlClient;
          const phone = yield* device(lena, "marks-lena");
          const [named, unmarked] = [yield* photo("named"), yield* photo("unmarked")];

          for (const { hash, ct } of [named, unmarked]) yield* uploadFor(lena, { hash, ct });
          yield* phone.write("a", [named.hash]);

          yield* sql`
          update blob set unreferenced_since =
            case when hash = ${named.hash} then ${DateTime.toDateUtc(day(0))}::timestamptz end
          where account_id = ${lena.account}
        `;
          yield* Blobs.collect(day(40));

          expect([yield* stored(named.hash), yield* stored(unmarked.hash)]).toEqual([true, true]);
          expect([yield* rowsOf(named.hash), yield* rowsOf(unmarked.hash)]).toEqual([
            [{ account: lena.account, since: null }],
            [{ account: lena.account, since: DateTime.toDateUtc(day(40)) }],
          ]);
        }),
    );

    it.effect(
      "an object without a row, as a restore leaves it, goes 32 days after its upload",
      () =>
        Effect.gen(function* () {
          const { lena } = yield* Fixture.school("adopt");
          const sql = yield* SqlClient.SqlClient;
          const { hash, ct } = yield* photo("lost");
          yield* uploadFor(lena, { hash, ct });
          yield* sql`delete from blob where hash = ${hash}`;

          yield* Blobs.collect(day(5));
          expect(yield* rowsOf(hash)).toEqual([
            { account: null, since: DateTime.toDateUtc(day(0)) },
          ]);
          yield* Blobs.collect(day(33));
          expect(yield* stored(hash)).toBe(false);
        }),
    );

    it.effect("a server on an empty database keeps every photo it finds for two days", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("empty");
        const sql = yield* SqlClient.SqlClient;
        const { hash, ct } = yield* photo("old");
        yield* uploadFor(lena, { hash, ct });
        yield* sql`delete from blob where hash = ${hash}`;

        yield* Blobs.collect(day(300));
        yield* Blobs.collect(day(301.9));
        expect(yield* stored(hash)).toBe(true);
        yield* Blobs.collect(day(302));
        expect(yield* stored(hash)).toBe(false);
      }),
    );

    it.effect("an upload during the deletion of its blob goes through once that is over", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("race");
        const bucket = yield* MemoryBucket.Service;
        const { hash, ct } = yield* photo("race");
        yield* uploadFor(lena, { hash, ct });

        const [deleting, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];

        bucket.beforeRemove = () =>
          Effect.andThen(Deferred.succeed(deleting, undefined), Deferred.await(go));

        const collecting = yield* Effect.forkChild(Blobs.collect(day(40)));
        yield* Deferred.await(deleting);

        // Taken now, the deletion would take its object. The phone tries again later.
        expect(yield* Effect.flip(uploadFor(lena, { hash, ct }))).toEqual(
          Ports.BucketUnavailable.make(),
        );

        yield* Deferred.succeed(go, undefined);
        yield* Fiber.join(collecting);
        bucket.beforeRemove = () => Effect.void;
        yield* uploadFor(lena, { hash, ct });

        expect([yield* stored(hash), (yield* rowsOf(hash)).length]).toEqual([true, 1]);
      }),
    );

    it.effect.each([
      "that fails",
      // As when the server stops while the bucket has the request.
      "without an answer",
    ])("a deletion %s and still lands later takes no photo a row names", (how) =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school(`lands late ${how}`);
        const bucket = yield* MemoryBucket.Service;
        const phone = yield* device(lena, `lands late ${how}`);
        const { hash, ct } = yield* photo(`lands late ${how}`);
        yield* uploadFor(lena, { hash, ct });
        const sent = yield* Deferred.make<void>();

        bucket.beforeRemove = (each) => {
          if (each !== hash) return Effect.void;

          return Effect.andThen(
            Deferred.succeed(sent, undefined),
            how === "that fails" ? Effect.fail(Ports.BucketUnavailable.make()) : Effect.never,
          );
        };

        const collecting = yield* Effect.forkChild(Blobs.collect(day(40)));
        yield* Deferred.await(sent);
        yield* how === "that fails" ? Fiber.await(collecting) : Fiber.interrupt(collecting);
        bucket.beforeRemove = () => Effect.void;

        // The object is still there, so nothing but the open deletion tells the phone to wait.
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Retry"]);
        expect(yield* Effect.flip(uploadFor(lena, { hash, ct }))).toEqual(
          Ports.BucketUnavailable.make(),
        );

        // The tests share one clock, so those that move it come last. The bucket has ten minutes from
        // when the server stops waiting, which can be a while after it noted the deletion.
        yield* TestClock.adjust("11 minutes");
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Retry"]);
        bucket.objects.delete(hash);
        yield* TestClock.adjust("4 minutes");
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["BlobsMissing", hash]);
        yield* uploadFor(lena, { hash, ct });
        expect(tagOf(yield* phone.write("a", [hash]))).toEqual(["Applied"]);
        expect(yield* stored(hash)).toBe(true);
      }),
    );

    it.effect("one object the bucket won't delete fails the run and stops no other", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("stubborn");
        const bucket = yield* MemoryBucket.Service;
        const [stubborn, other] = [yield* photo("stubborn"), yield* photo("other")];

        for (const { hash, ct } of [stubborn, other]) yield* uploadFor(lena, { hash, ct });

        bucket.beforeRemove = (hash) =>
          hash === stubborn.hash ? Effect.fail(Ports.BucketUnavailable.make()) : Effect.void;

        expect(yield* Effect.flip(Blobs.collect(day(40)))).toEqual(
          Blobs.Incomplete.make({ blobs: 1 }),
        );
        expect([yield* stored(stubborn.hash), yield* stored(other.hash)]).toEqual([true, false]);

        // The deletion that failed may still land, so the job sends no other before that is over.
        bucket.beforeRemove = () => Effect.void;
        yield* Effect.flip(Blobs.collect(day(40)));
        expect(yield* stored(stubborn.hash)).toBe(true);

        yield* TestClock.adjust("15 minutes");
        yield* Blobs.collect(day(40));
        expect(yield* stored(stubborn.hash)).toBe(false);
      }),
    );

    it.effect(
      "a deletion that was held up doesn't go out, since phones no longer wait for it",
      () =>
        Effect.gen(function* () {
          const { lena } = yield* Fixture.school("held-up");
          const sql = yield* SqlClient.SqlClient;
          const { hash, ct } = yield* photo("held up");
          yield* uploadFor(lena, { hash, ct });
          const [held, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];

          yield* Effect.forkChild(
            sql.withTransaction(
              Effect.andThen(
                Blobs.lock([hash]),
                Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(go)),
              ),
            ),
          );
          yield* Deferred.await(held);
          const collecting = yield* Blobs.collect(day(40)).pipe(Effect.flip, Effect.forkChild);

          yield* sql`
          select 1 from pg_locks where locktype = 'advisory' and not granted
            and database = (select oid from pg_database where datname = current_database())
        `.pipe(Effect.repeat({ until: (waiting) => waiting.length > 0 }));
          yield* TestClock.adjust("2 minutes");
          yield* Deferred.succeed(go, undefined);

          expect(yield* Fiber.join(collecting)).toEqual(Blobs.Incomplete.make({ blobs: 1 }));
          expect(yield* stored(hash)).toBe(true);

          // The next run sends it.
          yield* TestClock.adjust("15 minutes");
          yield* Blobs.collect(day(40));
          expect(yield* stored(hash)).toBe(false);
        }),
    );

    it.effect("an upload nobody names goes 32 days after its command, however late it came", () =>
      Effect.gen(function* () {
        const { lena } = yield* Fixture.school("late");
        const late = yield* photo("removed again before the phone was back online");
        yield* TestClock.adjust("1 hour");
        yield* uploadFor(lena, late, day(0));

        yield* Blobs.collect(day(31.9));
        expect(yield* stored(late.hash)).toBe(true);
        yield* Blobs.collect(day(32));
        expect(yield* stored(late.hash)).toBe(false);
      }),
    );

    it.effect("a deleted notebook and account leave their blobs without an account at once", () =>
      Effect.gen(function* () {
        const { lena, tom, school } = yield* Fixture.school("leave");
        const sql = yield* SqlClient.SqlClient;
        const phone = yield* device(lena, "leave-lena");
        yield* device(tom, "leave-tom");
        const [here, there] = [yield* photo("here"), yield* photo("there")];

        for (const { hash, ct } of [here, there]) yield* uploadFor(lena, { hash, ct });
        yield* phone.write("a", [here.hash]);

        // A notebook at another school, whose rows a school's exit leaves alone.
        yield* (yield* Spaces.Service).create("leave-second", Fixture.Notebook, { parent: school });
        yield* sql`
          insert into sync_row (space_id, tbl, id, version, envelope, ct)
          values ('leave-second', '', 'b', 1, jsonb_build_object('blobs', jsonb_build_array(${there.hash}::text)), '\\x00')
        `;
        yield* Blobs.named([there.hash]);

        // Later than its day, as when a restore brought the notebook back.
        yield* TestClock.adjust("1 hour");
        yield* sql.withTransaction(
          Effect.andThen(
            Blobs.leave([lena.notebook], day(0)),
            sql`delete from sync_row where space_id = ${lena.notebook}`,
          ),
        );

        const now = DateTime.toDateUtc(day(0));
        expect([yield* rowsOf(here.hash), yield* rowsOf(there.hash)]).toEqual([
          [{ account: null, since: now }],
          [{ account: lena.account, since: null }],
        ]);

        yield* Blobs.forget(lena.account);
        expect(yield* rowsOf(there.hash)).toEqual([{ account: null, since: null }]);
      }),
    );
  });
});

/** Backups here are PostgreSQL's own dumps where it matters what one holds, and else rows put back. */
import { describe, expect, layer } from "@effect/vitest";
import { CivilTime, School } from "@stu/core";
import { AccountKey, Wrapper } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import { SyncEpoch } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { AccountLock } from "../account/AccountLock.ts";
import { Deletion } from "../account/Deletion.ts";
import { InstructedDeletion } from "../account/InstructedDeletion.ts";
import { AccountAddress } from "../auth/AccountAddress.ts";
import { CardLogins } from "../auth/CardLogins.ts";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { KeyStore } from "../keys/KeyStore.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { ProcessingAgreement } from "../school/ProcessingAgreement.ts";
import { SchoolExit } from "../school/SchoolExit.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { DeletionList } from "./DeletionList.ts";
import { DeletionListJob } from "./DeletionListJob.ts";
import { DeletionRepeat } from "./DeletionRepeat.ts";
import { DeletionStore } from "./DeletionStore.ts";
import { DeletionStoreTesting } from "./DeletionStoreTesting.ts";
import { RestoreCommand } from "./RestoreCommand.ts";

const see = School.Id.make("am-see");
const wald = School.Id.make("im-wald");

const decodeDay = Schema.decodeEffect(CivilTime.PlainDate);

const statementText = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(Wrapper.Statement)),
);

const day = (text: string) => Effect.orDie(decodeDay(text));

/** What a step answered, or the tag of its failure. */
const outcome = <A, E extends { readonly _tag: string }, R>(step: Effect.Effect<A, E, R>) =>
  Effect.match(step, { onSuccess: () => "done", onFailure: ({ _tag }) => _tag });

const open = (...flags: ReadonlyArray<string>) =>
  outcome(
    Command.runWith(
      Command.make("console").pipe(Command.withSubcommands([RestoreCommand.command])),
      { version: "test" },
    )(["restore", "open", ...flags]),
  );

/** An account with an address, at `schools`. With a passkey, it can do without the address. */
const account = Effect.fn("DeletionRepeatTest.account")(function* (
  id: string,
  schools: ReadonlyArray<School.Id> = [],
  passkey?: "with a passkey",
) {
  yield* SchoolTesting.account(id);

  for (const school of schools) yield* joins(id, school);

  if (passkey !== undefined) yield* addsPasskey(id);
});

const joins = Effect.fn("DeletionRepeatTest.joins")(function* (id: string, school: School.Id) {
  const sql = yield* SqlClient.SqlClient;
  const notebook = `${id}-${school}`;
  yield* sql`insert into space (id, kind, parent_id) values (${notebook}, 'notebook', ${school})`;
  yield* sql`
    insert into school_access (account_id, school_id, notebook_id)
    values (${id}, ${school}, ${notebook})
  `;
});

/** A sign-up under way with one of the school's codes, which hasn't admitted the account yet. */
const signsUp = Effect.fn("DeletionRepeatTest.signsUp")(function* (id: string, school: School.Id) {
  const sql = yield* SqlClient.SqlClient;
  const { code } = yield* AccessCodes.mint({ school, kind: "student", maxUses: 5 });
  yield* AccessCodes.reserve(code);

  yield* sql`
    insert into access_sign_up (account_id, reservation_id)
    select ${id}, r.id from access_reservation r
    join access_code c on c.id = r.code_id where c.school_id = ${school}
  `;
});

const addsPasskey = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into auth_passkey
        (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt")
      values (${id}, 'key', ${id}, ${id}, 0, 'multiDevice', true, now())
    `,
  );

/** A confirmed Notfallkarte that opens the notebook and signs in nowhere, as one made beside an address. */
const addsCard = Effect.fn("DeletionRepeatTest.addsCard")(
  function* (id: string) {
    const sql = yield* SqlClient.SqlClient;
    const secret = (length: number) => Redacted.make(new Uint8Array(length).fill(7));

    const { statement } = yield* Wrapper.create(
      { id: `${id}-card`, kind: "code", place: "card", credentialId: "" },
      secret(16),
      yield* AccountKey.derive(secret(32), id, 0),
    );

    yield* sql`
      insert into key_wrapper (account_id, id, kind, credential_id, statement)
      values (${id}, ${statement.id}, ${statement.kind}, '',
        ${yield* statementText(statement)}::jsonb)
    `;
  },
  Effect.provide(TestCrypto.layer("DeletionRepeat.test")),
);

/** Takes the address off as the student does, whose own route `Auth.test.ts` covers. */
const removesAddress = Effect.fn("DeletionRepeatTest.removesAddress")(function* (id: string) {
  expect(
    yield* AccountAddress.removeAgain(id, yield* DateTime.now, KeyStore.authSteps.openedBy),
  ).toBe("removed");
  yield* DeletionList.note(DeletionStore.Address.make({ account: id }), yield* DateTime.now);
});

/** Every account, whether it has its address, and its schools, then the schools. */
const everyone = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly line: string }>`
    select u.id || case when u.email like '%.invalid' then ' without address' else '' end
      || coalesce((select ' at ' || string_agg(a.school_id, ' ' order by a.school_id)
        from school_access a where a.account_id = u.id), '') as line
    from auth_user u
    union all select 'school ' || id from space where kind = 'school'
    order by line
  `;

  return rows.map(({ line }) => line);
});

/** Two schools and no account, on a list and a server that ran just now. */
const world = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bucket = yield* DeletionStoreTesting.Bucket;
  yield* sql`
    truncate auth_user, space, listed_deletion, deletion_list, job_run, processing_agreement,
      school_exit, instructed_deletion cascade
  `;
  yield* sql`update restore_start set opened_at = now()`;
  bucket.objects.clear();
  bucket.down = () => false;
  yield* sql`insert into space (id, kind) values (${see}, 'school'), (${wald}, 'school')`;
  yield* ProcessingAgreement.set(see, Option.some(yield* day("2026-11-02")), "hauke");
  yield* Jobs.recordRun("heartbeat");
  yield* DeletionListJob.runDue;

  return bucket;
});

/** Dumps the database, and answers the step that puts the dump back over it. */
const backup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const files = yield* FileSystem.FileSystem;
  const dump = `${yield* files.makeTempDirectoryScoped()}/dump`;
  const [row] = yield* sql<{ readonly name: string }>`select current_database() as name`;
  const database = row?.name ?? "";
  yield* Postgres18.run("pg_dump", ["-Fc", "-f", dump, database]);

  return {
    restore: Postgres18.run("pg_restore", [
      "--clean",
      "--if-exists",
      "--single-transaction",
      "-d",
      database,
      dump,
    ]),
  };
});

/** What `backup`'s step does to the mark (`SyncEpoch.test.ts`), for a test that puts rows back. */
const marked = Effect.flatMap(SqlClient.SqlClient, (sql) => sql`update sync_epoch set id = id`);

const ends = Effect.fn("DeletionRepeatTest.ends")(function* (school: School.Id) {
  const today = School.today(undefined, DateTime.toEpochMillis(yield* DateTime.now));

  yield* SchoolExit.record(school, {
    choice: "delete",
    instructedOn: today,
    endsOn: today,
    earlier: true,
    by: "hauke",
  });
});

const server = Layer.mergeAll(
  DatabaseTesting.serving.pipe(Layer.provideMerge(SchoolTesting.database)),
  DeletionStoreTesting.layer,
  Deletion.ended,
);

describe.skipIf(Postgres18.socket === null)("DeletionRepeat on PostgreSQL 18", () => {
  // The live clock, since rows take the database's own time.
  layer(server, { excludeTestServices: true })((it) => {
    it.effect(
      "after a restore, each deletion happens again as it did, and nobody else loses anything",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* world;
          yield* account("deletes", [wald]);
          yield* account("only-see", [see]);
          yield* account("both", [see, wald]);
          yield* account("joins-wald-later", [see]);
          yield* account("instructed", [wald]);
          yield* account("joins-see-later", [wald]);
          yield* account("drops-address", [], "with a passkey");
          yield* account("gets-passkey-later");
          yield* account("gets-card-later", [], "with a passkey");
          yield* sql`
            insert into account_key (account_id, generation, record) values ('gets-card-later', 0, '{}')
          `;
          yield* account("card-needs-address", [], "with a passkey");
          yield* addsCard("card-needs-address");
          yield* account("signs-up-at-see");
          yield* signsUp("signs-up-at-see", see);
          yield* account("stays", [wald], "with a passkey");
          yield* account("had-another-address", [], "with a passkey");
          // Known to the backup: the address it has now came after this one went.
          yield* removesAddress("had-another-address");
          yield* sql`
            update auth_user set email = 'new@example.org', "updatedAt" = now()
            where id = 'had-another-address'
          `;
          // Each has a phone, and one a photo in its notebook.
          yield* sql`
            insert into auth_session (id, "userId", token, "expiresAt")
            values ('phone-1', 'deletes', 'deletes-phone', now() + interval '1 day'),
              ('phone-2', 'only-see', 'only-see-phone', now() + interval '1 day')
          `;
          yield* sql`insert into blob (hash, account_id, bytes) values ('photo', 'deletes', 65564)`;
          yield* sql`
            insert into sync_row (space_id, tbl, id, version, envelope, ct)
            values (${`deletes-${wald}`}, '', 'with-photo', 1, '{"blobs":["photo"]}', '\\x00')
          `;
          const { restore } = yield* backup;

          yield* Deletion.run("deletes", { listed: true });
          const deletedBy = yield* DateTime.now;
          yield* InstructedDeletion.run("instructed", wald, { reference: "1", by: "hauke" });
          yield* joins("joins-see-later", see);
          yield* InstructedDeletion.run("joins-see-later", wald, {
            reference: "2",
            by: "hauke",
          });
          yield* joins("joins-wald-later", wald);
          yield* joins("signs-up-at-see", see);
          yield* joins("signs-up-at-see", wald);
          yield* removesAddress("drops-address");
          yield* addsPasskey("gets-passkey-later");
          yield* removesAddress("gets-passkey-later");
          yield* removesAddress("gets-card-later");
          // Its next card signs in, and the backup only has the one that needs the address.
          yield* sql`
            insert into auth_account (id, "accountId", "providerId", "userId")
            values ('card-login', 'card-login', ${CardLogins.provider}, 'card-needs-address')
          `;
          yield* removesAddress("card-needs-address");
          // It goes with a school at which the backup doesn't have it.
          yield* ends(see);
          yield* SchoolExit.erase(see, "hauke");
          yield* DeletionListJob.runDue;
          const deleted = yield* everyone;

          yield* restore;
          expect(yield* everyone).toHaveLength(15);
          // Twice at once, as when the host repeats a deploy that still runs.
          expect(
            yield* Effect.all([outcome(DeletionRepeat.start), outcome(DeletionRepeat.start)], {
              concurrency: "unbounded",
            }),
          ).toEqual(["done", "done"]);

          expect(yield* everyone).toEqual([
            "both at im-wald",
            // The backup is older than its new card, or its passkey: without the address, the old
            // card would reach no account once the passkey is lost, and the other sign in nowhere.
            "card-needs-address",
            "drops-address without address",
            // An address opens no notebook, so keeping it wouldn't bring back the card made since.
            "gets-card-later without address",
            "gets-passkey-later",
            "had-another-address",
            // Its other school came after the backup, so it is gone with everything else of then.
            "joins-wald-later",
            "school im-wald",
            // The backup only knows its sign-up at the school that ended. Another school kept it.
            "signs-up-at-see",
            "stays at im-wald",
          ]);
          // The accounts that stay are those that stood after the deletions.
          expect((yield* everyone).map((line) => line.split(" ")[0])).toEqual(
            deleted.map((line) => line.split(" ")[0]),
          );
          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("RestoreCommand.Refused");
          // Their phones wipe themselves, the one whose school ended after its last step.
          expect([
            yield* Deletion.whyEnded("deletes-phone"),
            yield* Deletion.whyEnded("only-see-phone"),
          ]).toEqual([
            Option.some({ ending: "accountDeleted", schoolEnded: false }),
            Option.some({ ending: "accountDeleted", schoolEnded: true }),
          ]);
          // The photo's 32 days still run from the deletion, not from the repeat.
          expect(
            yield* sql`
              select account_id as account, unreferenced_since <= ${DateTime.toDateUtc(deletedBy)}
                as original
              from blob
            `,
          ).toEqual([{ account: null, original: true }]);

          // The host runs `prepare` again, once more while closed, and after the opening.
          const once = yield* sql`select * from listed_deletion order by id`;
          expect(yield* outcome(DeletionRepeat.start)).toBe("done");
          expect(yield* open("--confirm")).toBe("done");
          expect(yield* outcome(DeletionRepeat.start)).toBe("done");
          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("done");
          expect(yield* sql`select * from listed_deletion order by id`).toEqual(once);
        }).pipe(Effect.scoped),
    );

    // With its end on the list, or lost with the database, when only the backup knows that it started.
    it.effect.each(["that ended later", "that never ended"])(
      "a school's deletion %s, which the backup caught halfway, comes to its end",
      (how) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* world;
          yield* account("ada", [see]);
          yield* account("ben", [see]);
          yield* account("cem", [see]);
          yield* ends(see);
          // The deletion takes Ada, then waits for Ben, whom someone holds while the backup runs.
          const held = yield* DatabaseTesting.holding(AccountLock.alone("ben"));
          const deleting = yield* Effect.forkChild(SchoolExit.erase(see, "hauke"));
          yield* DatabaseTesting.someoneWaits;
          const { restore } = yield* backup;

          if (how === "that never ended") yield* DeletionListJob.runDue;
          yield* held.release;
          yield* Fiber.join(deleting);

          if (how === "that ended later") yield* DeletionListJob.runDue;

          yield* restore;
          expect(yield* everyone).toEqual([
            "ben at am-see",
            "cem at am-see",
            "school am-see",
            "school im-wald",
          ]);
          expect(yield* outcome(DeletionRepeat.start)).toBe("done");

          expect(yield* everyone).toEqual(["school im-wald"]);
          expect(
            yield* sql`select deleted_at is not null as finished, deleted_by as by from school_exit`,
          ).toEqual([{ finished: true, by: "prepare, after a restore" }]);
        }).pipe(Effect.scoped),
    );

    // The Löschbestätigung that `school exit show` prints takes its counts from there.
    it.effect("the record of a school deleted again counts what the first deletion took", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* world;
        yield* account("only-see", [see]);
        yield* account("both", [see, wald]);
        yield* ends(see);
        const { restore } = yield* backup;
        const planned = () => sql`select planned from school_exit`;
        yield* SchoolExit.erase(see, "hauke");
        yield* DeletionListJob.runDue;
        const first = yield* planned();

        yield* restore;
        expect(yield* outcome(DeletionRepeat.start)).toBe("done");

        expect(yield* planned()).toEqual(first);
        expect(first).toMatchObject([{ planned: { accounts: 1, keptAccounts: 1, notebooks: 2 } }]);
      }).pipe(Effect.scoped),
    );

    // As after an opening with a wrong key: the server wrote its own marker, and the entries of before
    // stay unreadable until somebody corrects the key.
    it.effect("on an opened server, the repeat stays due while an entry can't be read", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { objects } = yield* world;
        yield* account("deletes", [wald]);
        const { restore } = yield* backup;
        yield* Deletion.run("deletes", { listed: true });
        yield* DeletionListJob.runDue;
        yield* restore;
        const key = [...objects.keys()].find((each) => each !== "marker") ?? "";
        const entry = objects.get(key) ?? new Uint8Array();
        objects.set(key, new Uint8Array(99));
        expect(yield* outcome(DeletionRepeat.start)).toBe("RestoreCommand.Refused");
        expect(yield* open("--confirm", "--without-deletion-list")).toBe("done");
        yield* sql`update deletion_list set compared_at = null`;
        yield* DeletionListJob.runDue;

        expect(yield* outcome(DeletionRepeat.start)).toBe("done");
        expect((yield* DeletionList.standing).repeatDue).toBe(true);
        objects.set(key, entry);
        expect(yield* outcome(DeletionRepeat.start)).toBe("done");

        expect(yield* everyone).toEqual(["school am-see", "school im-wald"]);
        expect((yield* DeletionList.standing).repeatDue).toBe(false);
      }).pipe(Effect.scoped),
    );

    it.effect("a school with another AVV's day stays, and everything else is repeated", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* world;
        yield* account("deletes", [wald]);
        yield* account("only-see", [see]);
        yield* ends(see);
        const { restore } = yield* backup;
        yield* SchoolExit.erase(see, "hauke");
        yield* Deletion.run("deletes", { listed: true });
        yield* DeletionListJob.runDue;

        yield* restore;
        yield* ProcessingAgreement.set(see, Option.some(yield* day("2026-12-01")), "hauke");
        // Nor is it finished as one that the backup caught halfway.
        yield* sql`update school_exit set deleting_since = now()`;
        expect(yield* outcome(DeletionRepeat.start)).toBe("RestoreCommand.Refused");
        expect(yield* everyone).toEqual(["school am-see", "school im-wald"]);
        expect(yield* open("--confirm")).toBe("RestoreCommand.NotRepeated");

        // An opened server doesn't forget it either.
        expect(yield* open("--confirm", "--without-deletion-list")).toBe("done");
        expect(yield* outcome(DeletionRepeat.start)).toBe("done");
        expect(yield* everyone).toEqual(["school am-see", "school im-wald"]);
        expect((yield* DeletionList.standing).repeatDue).toBe(true);

        yield* ProcessingAgreement.set(see, Option.some(yield* day("2026-11-02")), "hauke");
        expect(yield* outcome(DeletionRepeat.start)).toBe("done");
        expect(yield* everyone).toEqual(["school im-wald"]);
        expect((yield* DeletionList.standing).repeatDue).toBe(false);
      }).pipe(Effect.scoped),
    );

    it.effect(
      "opened without the list, the server deletes again once it can read it, but nothing that came later",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const bucket = yield* world;
          yield* account("deletes", [wald]);
          yield* account("drops-address", [], "with a passkey");
          yield* account("new-address", [], "with a passkey");
          yield* account("rejoins", [see, wald]);
          const { restore } = yield* backup;
          yield* Deletion.run("deletes", { listed: true });
          yield* removesAddress("drops-address");
          yield* removesAddress("new-address");
          yield* InstructedDeletion.run("rejoins", see, { reference: "1", by: "hauke" });
          yield* DeletionListJob.runDue;

          yield* restore;
          bucket.down = () => true;
          expect(yield* outcome(DeletionRepeat.start)).toBe("RestoreCommand.Refused");
          expect(yield* open("--confirm")).toBe("RestoreCommand.NotRepeated");
          expect(yield* open("--without-deletion-list")).toBe("RestoreCommand.NotConfirmed");
          expect(yield* open("--confirm", "--without-deletion-list")).toBe("done");
          expect(yield* outcome(DeletionRepeat.start)).toBe("done");
          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("done");
          expect(yield* everyone).toContain("deletes at im-wald");

          // By the clock that dated the deletions, as the repeat compares the two.
          const later = DateTime.toDateUtc(yield* DateTime.now);
          yield* sql`
            update auth_user set email = 'later@example.org', "updatedAt" = ${later}
            where id = 'new-address'
          `;
          yield* sql`
            update school_access set admitted_at = ${later}
            where account_id = 'rejoins' and school_id = ${see}
          `;
          bucket.down = () => false;
          // The open server writes its own marker, which names nothing of before the restore.
          yield* DeletionListJob.runDue;
          expect(yield* outcome(DeletionRepeat.start)).toBe("done");

          expect(yield* everyone).toEqual([
            "drops-address without address",
            "new-address",
            "rejoins at am-see im-wald",
            "school am-see",
            "school im-wald",
          ]);
          expect((yield* DeletionList.standing).repeatDue).toBe(false);
        }).pipe(Effect.scoped),
    );

    // In the backup it's the account's only school, but nobody ever deleted the account.
    it.effect.each(["fails once", "is gone"])(
      "when an account's own entry %s, the school's repeat takes its part and not the account",
      (how) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { objects } = yield* world;
          yield* account("joins-wald-later", [see]);
          const { restore } = yield* backup;
          yield* joins("joins-wald-later", wald);
          yield* ends(see);
          yield* SchoolExit.erase(see, "hauke");
          yield* DeletionListJob.runDue;
          yield* restore;
          const list = yield* Effect.orDie(Effect.fromOption(yield* DeletionStore.Service));

          for (const id of (yield* list.names).ids) {
            const { entry } = yield* Effect.fromOption(yield* list.get(id));

            if (how === "is gone" && entry._tag === "Part") objects.delete(`entries/${id}`);
          }

          if (how === "fails once") {
            // A sequence counts on when its transaction fails.
            yield* sql`create sequence tries`;
            yield* sql`
              create function fails_once() returns trigger language plpgsql as $$
              begin
                if nextval('tries') = 1 then raise exception 'once'; end if;
                return old;
              end $$
            `;
            yield* sql`
              create trigger once before delete on school_access
              for each row execute function fails_once()
            `;
          }

          expect(yield* outcome(DeletionRepeat.start)).toBe("RestoreCommand.Refused");
          expect((yield* everyone)[0]).toMatch(/^joins-wald-later/u);

          if (how === "fails once") {
            expect(yield* outcome(DeletionRepeat.start)).toBe("done");
            yield* sql`drop function fails_once() cascade`;
            yield* sql`drop sequence tries`;
          } else {
            expect(yield* open("--confirm", "--without-deletion-list")).toBe("done");
            expect(yield* outcome(DeletionRepeat.start)).toBe("done");
          }

          expect(yield* everyone).toEqual(["joins-wald-later", "school im-wald"]);
          expect((yield* DeletionList.standing).repeatDue).toBe(false);
        }).pipe(Effect.scoped),
    );

    /** One case: what became of the list or the server since the deletion, and what `prepare` makes of it. */
    interface Case {
      readonly name: string;
      readonly change: (
        entries: { readonly before: string; readonly since: string },
        bucket: DeletionStoreTesting.Bucket["Service"],
      ) => Effect.Effect<unknown, never, SqlClient.SqlClient | DeletionStore.Service>;
      readonly store?: "none";
      readonly closed: boolean;
      /** Whether the account deleted since the backup is gone again. */
      readonly gone: boolean;
    }

    const running = (
      statement: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>,
    ) => Effect.orDie(Effect.flatMap(SqlClient.SqlClient, statement));

    const cases: ReadonlyArray<Case> = [
      { name: "a whole list", change: () => Effect.void, closed: false, gone: true },
      {
        name: "a server without a list",
        change: () => Effect.void,
        store: "none",
        closed: true,
        gone: false,
      },
      {
        name: "a store that doesn't answer",
        change: (_, bucket) => Effect.sync(() => (bucket.down = () => true)),
        closed: true,
        gone: false,
      },
      {
        name: "a store that stops answering halfway",
        change: ({ since }, bucket) => Effect.sync(() => (bucket.down = (key) => key === since)),
        closed: true,
        gone: false,
      },
      {
        name: "no marker",
        change: (_, { objects }) => Effect.sync(() => objects.delete("marker")),
        closed: true,
        gone: false,
      },
      {
        name: "a marker from before the backup",
        change: () =>
          running((sql) => sql`update deletion_list set marked_at = now() + interval '1 minute'`),
        closed: true,
        gone: true,
      },
      {
        name: "an entry gone that only the marker names",
        change: ({ since }, { objects }) => Effect.sync(() => objects.delete(since)),
        closed: true,
        gone: false,
      },
      {
        name: "an entry gone whose time was over",
        change: Effect.fnUntraced(function* () {
          const store = yield* Effect.fromOption(yield* DeletionStore.Service);
          const marker = yield* Effect.fromOption(yield* store.marker);
          const at = DateTime.subtract(marker.at, { days: 33 });
          const id = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";
          yield* store.mark({ at: marker.at, entries: [...marker.entries, { id, at }] });
        }, Effect.orDie),
        closed: false,
        gone: true,
      },
      {
        name: "an entry gone that only the backup names",
        change: Effect.fnUntraced(function* ({ before }, { objects }) {
          const store = yield* Effect.fromOption(yield* DeletionStore.Service);
          const { at, entries } = yield* Effect.fromOption(yield* store.marker);
          objects.delete(before);
          yield* store.mark({ at, entries: entries.filter(({ id }) => !before.endsWith(id)) });
        }, Effect.orDie),
        closed: true,
        gone: true,
      },
      {
        name: "an altered entry",
        change: ({ since }, { objects }) =>
          Effect.sync(() => objects.set(since, new Uint8Array(99))),
        closed: true,
        gone: false,
      },
      {
        name: "an entry of someone else's under a number",
        change: (_, { objects }) =>
          Effect.sync(() =>
            objects.set("entries/6f9619ff-8b86-4d01-b42d-00cf4fc964ff", new Uint8Array(99)),
          ),
        closed: true,
        gone: true,
      },
      {
        name: "things that can't be entries",
        change: (_, { objects }) =>
          Effect.sync(() =>
            objects.set("entries/x", new Uint8Array(9)).set("eu-setup-check/1", new Uint8Array(9)),
          ),
        closed: false,
        gone: true,
      },
      {
        // Saved by someone with the storage key alone, and put back once the database forgot it.
        name: "an old entry of ours put back",
        change: Effect.fnUntraced(function* () {
          const store = yield* Effect.fromOption(yield* DeletionStore.Service);
          const at = DateTime.subtract(yield* DateTime.now, { days: 35 });

          yield* store.put("6f9619ff-8b86-4d01-b42d-00cf4fc964ff", {
            at,
            entry: DeletionStore.Account.make({ account: "stays", schoolEnded: false }),
          });
        }, Effect.orDie),
        closed: true,
        gone: true,
      },
      {
        name: "a backup older than the entries live",
        change: () =>
          running((sql) => sql`update job_run set last_run_at = now() - interval '33 days'`),
        closed: true,
        gone: true,
      },
      {
        name: "a backup without a heartbeat",
        change: () => running((sql) => sql`truncate job_run`),
        closed: true,
        gone: true,
      },
      {
        name: "a deletion that fails",
        change: () =>
          running(
            (sql) => sql`
              create or replace rule keeps as on delete to school_access
              where old.account_id = 'deletes' do instead nothing
            `,
          ),
        closed: true,
        gone: false,
      },
    ];

    it.effect.each(cases)("$name: closed $closed, deleted again $gone", (one) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const bucket = yield* world;
        yield* sql`drop rule if exists keeps on school_access`;
        yield* account("stays");
        yield* account("deletes", [wald]);
        yield* account("drops-address", [], "with a passkey");
        yield* removesAddress("drops-address");
        yield* DeletionListJob.runDue;
        const before = [...bucket.objects.keys()].find((key) => key !== "marker") ?? "";
        const { markedAt } = yield* DeletionList.standing;
        yield* Deletion.run("deletes", { listed: true });
        yield* DeletionListJob.runDue;

        const since =
          [...bucket.objects.keys()].find((key) => key !== "marker" && key !== before) ?? "";

        // The restore: the account is back, and its number and the later marker's time are not.
        yield* account("deletes", [wald]);
        yield* sql`delete from listed_deletion where id = ${since.slice("entries/".length)}::uuid`;
        yield* sql`
          update deletion_list set marked_at = ${Option.getOrNull(Option.map(markedAt, DateTime.toDateUtc))}
        `;
        yield* marked;
        yield* one.change({ before, since }, bucket);

        const step =
          one.store === "none"
            ? DeletionRepeat.start.pipe(Effect.provideService(DeletionStore.Service, Option.none()))
            : DeletionRepeat.start;

        const answers = [yield* outcome(step), yield* outcome(step)];
        const accounts = yield* everyone;
        yield* sql`drop rule if exists keeps on school_access`;

        expect({ answers, gone: !accounts.some((line) => line.startsWith("deletes")) }).toEqual({
          answers: one.closed
            ? ["RestoreCommand.Refused", "RestoreCommand.Refused"]
            : ["done", "done"],
          gone: one.gone,
        });
        expect(accounts).toContain("stays");
        expect(yield* open("--confirm")).toBe(one.closed ? "RestoreCommand.NotRepeated" : "done");
      }),
    );

    // Nothing in the database shows an old copy of its data files. The list is ahead of it.
    it.effect(
      "a list ahead of the database is one restore, however many starts see it at once",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* world;
          yield* sql`update deletion_list set marked_at = marked_at - interval '1 hour'`;
          const starts = () => sql`select 1 from restore_start`;
          const before = (yield* starts()).length;

          yield* Effect.all(
            Array.from({ length: 3 }, () => outcome(DeletionRepeat.start)),
            { concurrency: "unbounded" },
          );

          expect((yield* starts()).length - before).toBe(1);
          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("RestoreCommand.Refused");
          expect(yield* open("--confirm")).toBe("done");
        }),
    );

    // `serve` ran on the copy before, so its heartbeat is of today. It never wrote a marker there.
    it.effect("an old copy of the files is as old as its last marker, not as its heartbeat", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* world;
        yield* sql`update deletion_list set marked_at = marked_at - interval '40 days'`;
        const { markedAt } = yield* DeletionList.standing;

        expect(yield* outcome(DeletionRepeat.start)).toBe("RestoreCommand.Refused");
        expect(yield* SyncEpoch.closed).toEqual(Option.some({ dataUntil: markedAt }));
      }),
    );

    it.effect("an ordinary start repeats nothing, whatever the list holds", () =>
      Effect.gen(function* () {
        const bucket = yield* world;
        yield* account("stays", [wald]);
        const store = yield* Effect.orDie(Effect.fromOption(yield* DeletionStore.Service));

        yield* store.put("6f9619ff-8b86-4d01-b42d-00cf4fc964ff", {
          at: yield* DateTime.now,
          entry: DeletionStore.Account.make({ account: "stays", schoolEnded: false }),
        });

        const first = yield* outcome(DeletionRepeat.start);
        bucket.down = () => true;

        expect([first, yield* outcome(DeletionRepeat.start)]).toEqual(["done", "done"]);
        expect(yield* outcome(RestoreCommand.requireOpen)).toBe("done");
        expect(yield* everyone).toContain("stays at im-wald");
      }),
    );

    it.effect("an empty database takes the list's numbers and stays open", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* world;
        yield* DeletionList.note(DeletionStore.Address.make({ account: "x" }), yield* DateTime.now);
        yield* DeletionListJob.runDue;
        yield* sql`truncate sync_epoch, restore_start, listed_deletion, deletion_list`;

        expect(yield* outcome(DeletionRepeat.start)).toBe("done");
        expect(yield* outcome(RestoreCommand.requireOpen)).toBe("done");
        expect(yield* sql`select 1 from listed_deletion where entry is null`).toHaveLength(1);
      }),
    );
  });
});

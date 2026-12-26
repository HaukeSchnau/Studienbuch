import { describe, expect, layer } from "@effect/vitest";
import { Notebook, School, Studienbuch } from "@stu/core";
import { Pull } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";
import { DeletionStore } from "../restore/DeletionStore.ts";
import { Access } from "../school/Access.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { Schools } from "../school/Schools.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { AccountLock } from "./AccountLock.ts";
import { Containment } from "./Containment.ts";
import { Deletion } from "./Deletion.ts";
import { InstructedDeletion } from "./InstructedDeletion.ts";

const { signedIn } = KeyStoreTesting;

/** A school with one course offered to grade 11, published on the TestClock's first day. */
const published = (id: string) =>
  Effect.gen(function* () {
    const school = School.Id.make(id);

    const { data } = yield* Schools.simple({
      id: school,
      school: { name: `Schule ${id}`, timeZone: School.defaultTimeZone },
      today: School.today(undefined, 0),
      gradeLevels: [11],
      subjects: [{ id: "ma", name: "Mathematik", shortName: "MA" }],
    });

    yield* Schools.publish(data, SchoolTesting.replacing);

    return school;
  });

/** Puts the account at `school` with the course it offers, and answers its notebook there. */
const admitted = (account: string, school: School.Id) =>
  Effect.gen(function* () {
    const choice = yield* Schools.offered(school, 11);
    const notebook = Notebook.Id.make(`nb-${account}-${school}`);

    yield* SchoolTesting.alsoAt(account, school, notebook);

    if (Option.isSome(choice)) yield* Access.enroll(notebook, choice.value);

    return notebook;
  });

/** An account at `schools`, signed in on its browser and its phone. Answers the phone's session. */
const twoDevices = (account: string, schools: ReadonlyArray<School.Id>) =>
  Effect.gen(function* () {
    yield* SchoolTesting.account(account);
    yield* Effect.forEach(schools, (school) => admitted(account, school), { concurrency: 1 });
    yield* signedIn(account, 0);

    return yield* signedIn(account, 1);
  });

/** Runs `first` and `second` behind a holder of the account's lock, and answers how each settled. */
const queued = <
  A,
  E extends { readonly _tag: string },
  R,
  B,
  E2 extends { readonly _tag: string },
  R2,
>(
  account: string,
  first: Effect.Effect<A, E, R>,
  second: Effect.Effect<B, E2, R2>,
) =>
  Effect.map(
    DatabaseTesting.behind(AccountLock.hold(account, "update"), first, second),
    ([one, other]) => [DatabaseTesting.settled(one), DatabaseTesting.settled(other)],
  );

const instruction = (account: string) => ({ reference: `IGS ${account}`, by: "hauke" });

/** What is noted to be repeated for the account after a restore (`DeletionList`). */
const listedFor = (account: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly entry: unknown }>`
      select entry from listed_deletion where entry ->> 'account' = ${account} order by at
    `,
  ).pipe(Effect.map((rows) => rows.map(({ entry }) => entry)));

/** The spaces at the school: its own, its courses and its notebooks. */
const spacesAt = (school: School.Id) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly id: string }>`
      select id from space where id = ${school} or parent_id = ${school} order by id
    `,
  ).pipe(Effect.map((rows) => rows.map(({ id }) => id)));

/** Where rows tie the account to the school, by table, leaving out those with none. */
const tiesTo = (account: string, school: School.Id) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<Record<string, number>>`
      with spaces as (select id from space where id = ${school} or parent_id = ${school}),
      reservations as (
        select r.id, r.spent_by, r.pending_account from access_reservation r
        join access_code c on c.id = r.code_id where c.school_id = ${school}
      )
      select
        (select count(*) from school_access where account_id = ${account} and school_id = ${school})::int
          as access,
        (select count(*) from space_member
          where account_id = ${account} and space_id in (select id from spaces))::int as members,
        (select count(*) from sync_reset
          where account_id = ${account} and space_id in (select id from spaces))::int as resets,
        (select count(*) from reservations
          where spent_by = ${account} or pending_account = ${account})::int as reservations,
        (select count(*) from access_sign_up
          where account_id = ${account} and reservation_id in (select id from reservations))::int
          as "signUps",
        (select count(*) from command_log l join sync_client c on c.id = l.client_id
          where c.account_id = ${account} and l.detail -> 'args' is not null
            and l.space_ids && array(select id from spaces))::int as arguments,
        (select count(*) from blob
          where account_id = ${account} and hash = ${`photo at ${school}`})::int as photos,
        (select count(*) from blob
          where account_id = ${account} and hash = ${`removed at ${school}`})::int as removed
    `,
  ).pipe(
    Effect.map(([counts]) =>
      Object.fromEntries(Object.entries(counts ?? {}).filter(([, count]) => count > 0)),
    ),
  );

/**
 * Ties of the account to the school beside its access and memberships: a spent use of the school's
 * code with a sign-up, a reset its laptop pages through in the School space, a Kurswahl its phone
 * sent for its notebook there, a photo in it, and one the student removed.
 */
const tied = (account: string, school: School.Id, notebook: string, mutationId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { code } = yield* AccessCodes.mint({ school, kind: "student", maxUses: 5 });
    yield* AccessCodes.reserve(code);

    yield* sql`
      update access_reservation set spent_at = now(), spent_by = ${account}
      where code_id in (select id from access_code where school_id = ${school})
    `;

    yield* sql`
      insert into access_sign_up (account_id, reservation_id)
      select ${account}, r.id from access_reservation r
      join access_code c on c.id = r.code_id where c.school_id = ${school}
    `;

    yield* sql`
      insert into sync_reset (client_id, space_id, account_id, version, floor)
      values (${`${account}-laptop`}, ${school}, ${account}, 1, 1)
    `;

    yield* sql`
      insert into sync_client (id, account_id, last_mutation_id)
      values (${`${account}-phone`}, ${account}, 2)
      on conflict do nothing
    `;

    yield* sql`
      insert into command_log
        (client_id, mutation_id, account_id, kind, name, version, detail, space_ids, sha256,
          applied, at, processed_at)
      values (
        ${`${account}-phone`}, ${mutationId}, ${account}, 'Mutate', 'enrollment.set', 1,
        jsonb_build_object('args', jsonb_build_object('notebook', ${notebook}::text)),
        array[${notebook}]::text[], ${`sha-${mutationId}`}, true, now(), now()
      )
    `;

    const photo = `photo at ${school}`;

    yield* sql`
      insert into blob (hash, account_id, bytes)
      values (${photo}, ${account}, 65564)
    `;

    yield* sql`
      insert into blob (hash, account_id, bytes, unreferenced_since)
      values (${`removed at ${school}`}, ${account}, 65564, now())
    `;

    yield* sql`
      insert into sync_row (space_id, tbl, id, version, envelope, ct)
      values (${notebook}, '', 'with-photo', 1,
        jsonb_build_object('blobs', jsonb_build_array(${photo}::text)), '\\x00')
    `;
  });

describe.skipIf(Postgres18.socket === null)("InstructedDeletion on PostgreSQL 18", () => {
  layer(
    Pull.layer(Studienbuch.schema.contract).pipe(
      Layer.provideMerge(SchoolTesting.database),
      Layer.merge(Deletion.ended),
    ),
  )((it) => {
    // The Urbs legal thread, 12.12.: each school is controller only for its own part.
    it.effect(
      "on one school's instruction, an account at two schools loses that school's access, memberships, notebook and ties, keeps the other's, and its phone drops them on its next pull",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const amSee = yield* published("part-am-see");
          const imWald = yield* published("part-im-wald");
          const phone = yield* twoDevices("nele", [amSee, imWald]);
          const leaving = Notebook.Id.make(`nb-nele-${amSee}`);
          const staying = Notebook.Id.make(`nb-nele-${imWald}`);
          yield* tied("nele", amSee, leaving, 1);
          yield* tied("nele", imWald, staying, 2);

          const there = yield* spacesAt(amSee);
          const before = yield* SchoolTesting.memberships("nele");
          const kept = before.filter((line) => !there.some((id) => line.includes(id)));

          const versions = yield* sql<{ readonly space: string; readonly version: number }>`
            select id as space, version::float8 as version from space
            where id = ${imWald} or parent_id = ${imWald}
          `;

          const deleted = yield* InstructedDeletion.run("nele", amSee, instruction("nele"));
          // The phone pulls with the cursors it held: am See's at 0, im Wald's current.
          const cursors = [...there.map((space) => ({ space, version: 0 })), ...versions];
          const pulled = yield* SchoolTesting.pullOnce("nele", cursors);

          expect({
            deleted,
            stillSignedIn: yield* Deletion.endedBy(phone),
            memberships: yield* SchoolTesting.memberships("nele"),
            notebooks: yield* sql`select id from space where id in (${leaving}, ${staying})`,
            leaving: yield* tiesTo("nele", amSee),
            staying: yield* tiesTo("nele", imWald),
            removed: pulled.removed,
            recorded: yield* sql`
              select instruction, school_id as school, by from instructed_deletion
              where instruction = 'IGS nele'
            `,
            listed: yield* listedFor("nele"),
          }).toEqual({
            deleted: { deleted: false, sessions: 0 },
            stillSignedIn: Option.none(),
            memberships: kept,
            notebooks: [{ id: staying }],
            leaving: {},
            staying: {
              access: 1,
              members: 3,
              resets: 1,
              reservations: 1,
              signUps: 1,
              arguments: 1,
              photos: 1,
            },
            removed: there,
            recorded: [{ instruction: "IGS nele", school: amSee, by: "hauke" }],
            listed: [DeletionStore.Part.make({ account: "nele", school: amSee })],
          });

          expect(kept).toHaveLength(3);
        }),
    );

    it.effect(
      "deletes an account at the instructing school alone as Konto löschen does, and refuses a school the account isn't at",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const amSee = yield* published("only-am-see");
          const imWald = yield* published("only-im-wald");
          yield* twoDevices("olaf", [amSee]);
          yield* twoDevices("pit", [imWald]);

          expect({
            olaf: yield* InstructedDeletion.run("olaf", amSee, instruction("olaf")),
            pit: yield* Effect.flip(InstructedDeletion.run("pit", amSee, instruction("pit"))).pipe(
              Effect.map((error) => error._tag),
            ),
            accounts: yield* sql`select id from auth_user where id in ('olaf', 'pit')`,
            pitAtWald: yield* tiesTo("pit", imWald),
            recorded: yield* sql`
              select instruction, school_id as school from instructed_deletion
              where instruction in ('IGS olaf', 'IGS pit')
            `,
            listed: [...(yield* listedFor("olaf")), ...(yield* listedFor("pit"))],
          }).toEqual({
            olaf: { deleted: true, sessions: 2 },
            pit: "Deletion.NotAtSchool",
            accounts: [{ id: "pit" }],
            pitAtWald: { access: 1, members: 3 },
            recorded: [{ instruction: "IGS olaf", school: amSee }],
            listed: [DeletionStore.Account.make({ account: "olaf", schoolEnded: false })],
          });
        }),
    );

    // docs/internals/sign-up-locks.md: each takes the account's lock first, so whichever comes
    // second sees the other's commit, and neither deadlocks.
    it.effect(
      "a deletion on instruction queues on the account's lock with an operator's device removal, with Konto löschen and with another school's, and records only a deletion it made",
      () =>
        Effect.gen(function* () {
          const amSee = yield* published("lock-am-see");
          const imWald = yield* published("lock-im-wald");
          const one = [amSee];
          const both = [amSee, imWald];

          const removal = (account: string, phone: string) =>
            Effect.as(Containment.removeDevices(account, [phone]), "removed");

          const ordered = (account: string, schools: typeof one, consoleFirst: boolean) =>
            Effect.gen(function* () {
              const phone = yield* twoDevices(account, schools);
              const removing = removal(account, phone);
              const deleting = InstructedDeletion.run(account, amSee, instruction(account));

              return consoleFirst
                ? yield* queued(account, deleting, removing)
                : yield* queued(account, removing, deleting);
            });

          // The app's deletion guards with a fresh sign-in, which runs under the same lock.
          const app = (account: string, schools: typeof one, consoleFirst: boolean) =>
            Effect.gen(function* () {
              yield* twoDevices(account, schools);

              const fromApp = Effect.as(
                Deletion.run(account, { listed: true }),
                "deleted by the app",
              );

              const deleting = InstructedDeletion.run(account, amSee, instruction(account));

              return consoleFirst
                ? yield* queued(account, deleting, fromApp)
                : yield* queued(account, fromApp, deleting);
            });

          // Each school instructs for its own part. Whichever comes second finds no other school.
          const schools = (account: string, seeFirst: boolean) =>
            Effect.gen(function* () {
              yield* twoDevices(account, both);
              const see = InstructedDeletion.run(account, amSee, instruction(`${account} see`));
              const wald = InstructedDeletion.run(account, imWald, instruction(`${account} wald`));

              return seeFirst
                ? yield* queued(account, see, wald)
                : yield* queued(account, wald, see);
            });

          const sql = yield* SqlClient.SqlClient;
          const kept = { deleted: false, sessions: 0 };

          expect({
            removalFirst: yield* ordered("pia", one, false),
            deletionFirst: yield* ordered("rob", one, true),
            appFirst: yield* app("uli", one, false),
            instructionFirst: yield* app("vera", one, true),
            keptRemovalFirst: yield* ordered("wim", both, false),
            keptDeletionFirst: yield* ordered("xia", both, true),
            keptAppFirst: yield* app("yan", both, false),
            keptInstructionFirst: yield* app("zoe", both, true),
            seeFirst: yield* schools("ada", true),
            waldFirst: yield* schools("bea", false),
            accounts: yield* sql`
              select id from auth_user
              where id in ('wim', 'xia', 'yan', 'zoe', 'ada', 'bea') order by id
            `,
            recorded: yield* sql`
              select instruction, school_id as school from instructed_deletion
              where school_id in (${amSee}, ${imWald}) order by instruction
            `,
          }).toEqual({
            removalFirst: ["removed", { deleted: true, sessions: 1 }],
            deletionFirst: [{ deleted: true, sessions: 2 }, "WaysIn.Gone"],
            appFirst: ["deleted by the app", "AccountLookup.UnknownAccount"],
            instructionFirst: [{ deleted: true, sessions: 2 }, "deleted by the app"],
            keptRemovalFirst: ["removed", kept],
            keptDeletionFirst: [kept, "removed"],
            keptAppFirst: ["deleted by the app", "AccountLookup.UnknownAccount"],
            keptInstructionFirst: [kept, "deleted by the app"],
            seeFirst: [kept, { deleted: true, sessions: 2 }],
            waldFirst: [kept, { deleted: true, sessions: 2 }],
            accounts: [{ id: "wim" }, { id: "xia" }],
            recorded: [
              { instruction: "IGS ada see", school: amSee },
              { instruction: "IGS ada wald", school: imWald },
              { instruction: "IGS bea see", school: amSee },
              { instruction: "IGS bea wald", school: imWald },
              { instruction: "IGS pia", school: amSee },
              { instruction: "IGS rob", school: amSee },
              { instruction: "IGS vera", school: amSee },
              { instruction: "IGS wim", school: amSee },
              { instruction: "IGS xia", school: amSee },
              { instruction: "IGS zoe", school: amSee },
            ],
          });
        }),
    );

    it.effect(
      "keeps a record through the end of the sixth year after its deletion's, by Germany's calendar",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          // The last second of 2020 in Germany, and the first of 2021, to the microsecond, as
          // `now()` writes them and a `Date` can't hold.
          yield* sql`
            insert into instructed_deletion (instruction, at, by) values
              ('in 2020', '2020-12-31T22:59:59.999999Z', 'hauke'),
              ('in 2021', '2020-12-31T23:00:00.000001Z', 'hauke')
          `;

          const forgetAt = (iso: string) => InstructedDeletion.forget(DateTime.makeUnsafe(iso));

          expect({
            lastDayOf2026: yield* forgetAt("2026-12-31T22:59:59Z"),
            newYear2027: yield* forgetAt("2026-12-31T23:00:00Z"),
            left: yield* sql`
              select instruction from instructed_deletion where instruction like 'in 20%'
            `,
          }).toEqual({
            lastDayOf2026: 0,
            newYear2027: 1,
            left: [{ instruction: "in 2021" }],
          });
        }),
    );
  });
});

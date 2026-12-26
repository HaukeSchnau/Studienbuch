import { describe, expect, layer } from "@effect/vitest";
import { School } from "@stu/core";
import { Postgres18 } from "@stu/sync/testing";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestConsole from "effect/testing/TestConsole";
import { AccountLookupTesting } from "../account/AccountLookupTesting.ts";
import { AccessCodes } from "./AccessCodes.ts";
import { AccessCommand } from "./AccessCommand.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolExitTesting } from "./SchoolExitTesting.ts";
import { SchoolTesting } from "./SchoolTesting.ts";
import { Schools } from "./Schools.ts";

/** `console access <args>`, with `stdin` as its standard input. */
const cli = (args: ReadonlyArray<string>, stdin = "") =>
  Command.runWith(Command.make("console").pipe(Command.withSubcommands([AccessCommand.command])), {
    version: "test",
  })(["access", ...args]).pipe(Effect.provide(AccountLookupTesting.onStdin(stdin)));

/** The tag `args` fail with, or `ok`. */
const outcome = (args: ReadonlyArray<string>, stdin = "") =>
  cli(args, stdin).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

const publish = (id: string, timeZone: string) =>
  Schools.publish(
    {
      id: School.Id.make(id),
      school: { name: id, timeZone },
      schoolYears: {},
      terms: {},
      subjects: {},
      classes: {},
      courses: {},
      offerings: {},
      teachers: {},
      rooms: {},
      closures: {},
      weekLabels: {},
      lessons: {},
      exams: {},
    },
    SchoolTesting.replacing,
  );

const codesOf = (school: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly expiresAt: string | null }>`
      select to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "expiresAt"
      from access_code where school_id = ${school} order by created_at, id
    `,
  ).pipe(Effect.map((rows) => rows.map(({ expiresAt }) => expiresAt)));

const create = (school: string, ...more: ReadonlyArray<string>) =>
  outcome(["code", "create", "--school", school, "--kind", "student", "--uses", "30", ...more]);

const admit = (account: string, school: string, ...more: ReadonlyArray<string>) =>
  outcome(["admit", "--email", "-", "--school", school, ...more], `${account}@example.test`);

/** What `access code list` prints for the school. */
const listed = (school: string) =>
  Effect.gen(function* () {
    const before = (yield* TestConsole.logLines).length;
    yield* cli(["code", "list", "--school", school]);

    return (yield* TestConsole.logLines).slice(before);
  });

const record = (school: string, signedOn: string, by = "hauke") =>
  outcome(["avv", "record", "--school", school, "--signed-on", signedOn, "--by", by]);

// The TestClock starts at 1970-01-01T00:00Z, which is 01:00 on 1 January in Berlin.
describe.skipIf(Postgres18.socket === null)("AccessCommand on PostgreSQL 18", () => {
  layer(SchoolTesting.database)((it) => {
    it.effect(
      "makes no codes and admits only --owner before the school's AVV is on record, and both after",
      () =>
        Effect.gen(function* () {
          const school = "am-see";
          yield* publish(school, "Europe/Berlin");
          yield* SchoolTesting.account("lena");
          yield* SchoolTesting.account("owner");

          // A code made before the guard, such as beta's for the owner, still reserves a sign-up.
          const { code } = yield* AccessCodes.mint({
            school: School.Id.make(school),
            kind: "student",
            maxUses: 1,
          });

          const before = {
            create: yield* create(school),
            admit: yield* admit("lena", school),
            ownerAdmitted: yield* admit("owner", school, "--owner"),
            tomorrow: yield* record(school, "1970-01-02"),
            notADate: yield* record(school, "01.01.1970"),
            nobody: yield* record(school, "1970-01-01", " "),
            codes: (yield* codesOf(school)).length,
            lena: yield* SchoolTesting.memberships("lena"),
            owner: (yield* SchoolTesting.memberships("owner")).length,
            reserved: (yield* AccessCodes.reserve(code)).schoolName,
          };

          const signed = {
            record: yield* record(school, "1970-01-01"),
            create: yield* create(school),
            admit: yield* admit("lena", school),
            codes: (yield* codesOf(school)).length,
            lena: (yield* SchoolTesting.memberships("lena")).length,
          };

          yield* cli(["avv", "clear", "--school", school, "--by", "hauke"]);

          const cleared = { create: yield* create(school), codes: (yield* codesOf(school)).length };

          expect({ before, signed, cleared }).toEqual({
            before: {
              create: "AccessCommand.NoCodesYet",
              admit: "AccessCommand.NoAdmissionYet",
              ownerAdmitted: "ok",
              tomorrow: "AccessCommand.SignedLater",
              notADate: "AccessCommand.BadSignedOn",
              nobody: "AccessCommand.NobodyNamed",
              codes: 1,
              lena: [],
              owner: 2,
              reserved: school,
            },
            signed: { record: "ok", create: "ok", admit: "ok", codes: 2, lena: 2 },
            cleared: { create: "AccessCommand.NoCodesYet", codes: 2 },
          });
        }),
    );

    it.effect("an admission during a publish waits for it before it holds the account", () =>
      Effect.gen(function* () {
        const school = "am-teich";
        yield* publish(school, "Europe/Berlin");
        yield* record(school, "1970-01-01");
        yield* SchoolTesting.account("ida");

        const raced = yield* SchoolTesting.pushDuringPublish(
          School.Id.make(school),
          "ida",
          admit("ida", school),
        );

        expect({ ...raced, ida: (yield* SchoolTesting.memberships("ida")).length }).toEqual({
          pushed: "Success",
          admitted: "ok",
          ida: 2,
        });
      }),
    );

    it.effect(
      "an expiry is a day the code works through, or a time at the school, never past",
      () =>
        Effect.gen(function* () {
          // 09:00 on 1 January in Tokyo, which has no daylight saving time.
          const school = "in-tokio";
          yield* publish(school, "Asia/Tokyo");
          yield* record(school, "1970-01-01");

          const tried = [
            "1970-01-01",
            "1970-01-01T18:30",
            "1970-01-01T09:00:01",
            "1970-01-01T09:00",
            "1969-12-31",
            "2027-02-30",
            "2027-01-31T24:00",
            "2027-01-31T18:00Z",
            "2027-01-31T18:00+01:00",
            "2027-01-31 18:00",
            "31.01.2027",
          ];

          const outcomes = yield* Effect.forEach(
            tried,
            (expires) =>
              Effect.map(create(school, "--expires", expires), (result) => `${expires} ${result}`),
            { concurrency: 1 },
          );

          // Berlin's clocks skip 02:00 to 03:00 on 28 March 2027 and show it twice on 31 October.
          const berlin = "am-rhein";
          yield* publish(berlin, "Europe/Berlin");
          yield* record(berlin, "1970-01-01");

          const changes = yield* Effect.forEach(
            ["2027-03-28T02:30", "2027-10-31T02:30", "2027-03-28T03:30"],
            (expires) =>
              Effect.map(create(berlin, "--expires", expires), (result) => `${expires} ${result}`),
            { concurrency: 1 },
          );

          expect({ outcomes, stored: yield* codesOf(school), changes }).toEqual({
            outcomes: [
              "1970-01-01 ok",
              "1970-01-01T18:30 ok",
              "1970-01-01T09:00:01 ok",
              "1970-01-01T09:00 AccessCommand.ExpiryPassed",
              "1969-12-31 AccessCommand.ExpiryPassed",
              "2027-02-30 AccessCommand.BadExpiry",
              "2027-01-31T24:00 AccessCommand.BadExpiry",
              "2027-01-31T18:00Z AccessCommand.BadExpiry",
              "2027-01-31T18:00+01:00 AccessCommand.BadExpiry",
              "2027-01-31 18:00 AccessCommand.BadExpiry",
              "31.01.2027 AccessCommand.BadExpiry",
            ],
            stored: ["1970-01-01T15:00:00Z", "1970-01-01T09:30:00Z", "1970-01-01T00:00:01Z"],
            changes: [
              "2027-03-28T02:30 AccessCommand.BadExpiry",
              "2027-10-31T02:30 AccessCommand.BadExpiry",
              "2027-03-28T03:30 ok",
            ],
          });
        }),
    );

    it.effect(
      "admits nobody and makes no codes, not even --owner, at a school with an exit on record",
      () =>
        Effect.gen(function* () {
          const school = "am-see-ending";
          yield* publish(school, "Europe/Berlin");
          yield* record(school, "1970-01-01");
          yield* SchoolTesting.account("tom-ending");

          const { id } = yield* AccessCodes.mint({
            school: School.Id.make(school),
            kind: "student",
            maxUses: 1,
          });

          yield* SchoolExitTesting.record(School.Id.make(school));

          const recorded = {
            admit: yield* admit("tom-ending", school),
            owner: yield* admit("tom-ending", school, "--owner"),
            tom: yield* SchoolTesting.memberships("tom-ending"),
            create: yield* create(school),
            listed: yield* listed(school),
          };

          yield* SchoolExit.cancel(School.Id.make(school));

          expect({
            recorded,
            cancelled: yield* admit("tom-ending", school),
            listed: yield* listed(school),
          }).toEqual({
            recorded: {
              admit: "SchoolExit.Recorded",
              owner: "SchoolExit.Recorded",
              tom: [],
              create: "AccessCommand.ExitRecorded",
              listed: [
                `${school} has an exit on record, ending on 2027-07-31, so none of its codes admits anyone. Only \`school exit cancel\` takes it back.`,
                `${id} student 0/1`,
              ],
            },
            cancelled: "ok",
            listed: [`${id} student 0/1`],
          });
        }),
    );

    it.effect("admits no account to a second school, and says where it is", () =>
      Effect.gen(function* () {
        const [first, second] = ["am-hafen", "am-markt"];

        for (const school of [first, second]) {
          yield* publish(school, "Europe/Berlin");
          yield* record(school, "1970-01-01");
        }

        yield* SchoolTesting.account("lea");
        const admitted = yield* admit("lea", first);
        const memberships = yield* SchoolTesting.memberships("lea");

        // The console prints its sentence, whose words may change.
        const refused = yield* Effect.flip(
          cli(["admit", "--account", "lea", "--school", second]),
        ).pipe(Effect.map((error) => (error._tag === "Access.OtherSchool" ? error : undefined)));

        const said = refused?.[CliError.userMessage] ?? "";

        expect({
          admitted,
          said: [first, second].map((school) => said.includes(school)),
          after: yield* SchoolTesting.memberships("lea"),
        }).toEqual({ admitted: "ok", said: [true, true], after: memberships });
      }),
    );

    it.effect(
      "admits an email account once its address is confirmed, and one without an address as it is",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const school = "am-moor";
          yield* publish(school, "Europe/Berlin");
          yield* record(school, "1970-01-01");

          // As sign-up leaves them: an address nobody confirmed yet, and a card account's
          // placeholder, which has nothing to confirm (ADR 0030).
          yield* sql`
            insert into auth_user (id, name, email, "emailVerified") values
              ('mia', '', 'mia@example.test', false),
              ('card', '', 'x7@konto.placeholder.invalid', false)
          `;

          const unconfirmed = {
            admit: yield* admit("mia", school),
            owner: yield* admit("mia", school, "--owner"),
            byId: yield* outcome(["admit", "--account", "mia", "--school", school]),
            inArguments: yield* outcome([
              "admit",
              "--email",
              "mia@example.test",
              "--school",
              school,
            ]),
            mia: yield* SchoolTesting.memberships("mia"),
          };

          const card = yield* outcome(["admit", "--account", "card", "--school", school]);

          yield* sql`update auth_user set "emailVerified" = true where id = 'mia'`;

          expect({ unconfirmed, card, confirmed: yield* admit("mia", school) }).toEqual({
            unconfirmed: {
              admit: "AccountLookup.Unconfirmed",
              owner: "AccountLookup.Unconfirmed",
              byId: "AccountLookup.Unconfirmed",
              inArguments: "AccountLookup.AddressInArguments",
              mia: [],
            },
            card: "ok",
            confirmed: "ok",
          });
        }),
    );
  });
});

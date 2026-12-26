import { describe, expect, layer } from "@effect/vitest";
import { School } from "@stu/core";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";
import { Access } from "../school/Access.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { Sessions } from "./Sessions.ts";
import { SessionsCommand } from "./SessionsCommand.ts";

const cli = (args: ReadonlyArray<string>) =>
  Command.runWith(
    Command.make("console").pipe(Command.withSubcommands([SessionsCommand.command])),
    { version: "test" },
  )(["sessions", "end", ...args]);

/** The tag `args` fail with, or `ok`. */
const outcome = (args: ReadonlyArray<string>) =>
  cli(args).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

const tomsCard =
  "1 account signs in again only with its Notfallkarte, having no address and no passkey";

const closing =
  "Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each device keeps its entries and unsent changes, stops syncing and asks to sign in again, then sends what waited.";

const keysStay = "Keys stay; to renew an account's key, end its sessions with --account.";

const renewal =
  "Its key renewal is due. The first of its devices that signs in again and holds the key renews it, leaving out the ended devices and every passkey link; each passkey links itself again at its next use on a device with the key. Until then its encrypted changes wait. A device whose key another device renewed first needs the Notfallkarte, or a passkey used since on a device with the key, before it sends.";

/** Each account whose key renewal is due, with the hashes of the tokens whose end made it due. */
const due = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{
    readonly account: string;
    readonly ended: ReadonlyArray<string>;
    readonly drop: boolean;
  }>`
    select account_id as account, ended_sessions as ended, drop_ended_links as drop
    from key_renewal order by account_id
  `,
).pipe(Effect.map((rows) => rows.map((row) => ({ ...row, ended: row.ended.toSorted() }))));

/** The SHA-256 of a session's token, as a renewal due keeps it. */
const tokenHash = (token: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((bytes) => Hex.encode(new Uint8Array(bytes))),
  );

/** The ids of the sessions left, sorted. */
const left = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ readonly id: string }>`select id from auth_session order by id`,
).pipe(Effect.map((rows) => rows.map(({ id }) => id)));

describe.skipIf(Postgres18.socket === null)("SessionsCommand on PostgreSQL 18", () => {
  layer(SchoolTesting.database)((it) => {
    it.effect(
      "ends one account's, one school's or every session, counting first, lets devices keep their data, and makes a key renewal due only for one account's",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const amSee = School.Id.make("am-see");
          const imWald = School.Id.make("im-wald");

          yield* sql`insert into space (id, kind) values (${amSee}, 'school'), (${imWald}, 'school')`;

          yield* SchoolTesting.account("lena");
          yield* SchoolTesting.account("ben");

          // Tom and Mia have no address. Mia signs in again with her passkey, Tom only with his card.
          yield* sql`
            insert into auth_user (id, name, email, "emailVerified") values
              ('tom', '', 'tom@konto.placeholder.invalid', false),
              ('mia', '', 'mia@konto.placeholder.invalid', false)
          `;

          yield* sql`
            insert into auth_passkey (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp")
            values ('mia-passkey', 'key', 'mia', 'mia-credential', 0, 'multiDevice', true)
          `;

          // Each has a key, so a renewal can be due. A leaked token carries no key, so only an
          // account's end makes one due (ADR 0047).
          yield* sql`
            insert into account_key (account_id, generation, record)
            select id, 0, '{}'::jsonb from auth_user
          `;

          yield* Access.admit("lena", amSee, Option.none());
          yield* Access.admit("tom", amSee, Option.none());
          yield* Access.admit("mia", imWald, Option.none());

          // Ben has no school. Lena's old tablet expired, which the hourly expiry job deletes.
          yield* sql`
            insert into auth_session (id, "expiresAt", token, "userId") values
              ('lena-laptop', now() + interval '1 day', 'token-lena-laptop', 'lena'),
              ('lena-phone', now() + interval '1 day', 'token-lena-phone', 'lena'),
              ('lena-tablet', now() - interval '1 day', 'token-lena-tablet', 'lena'),
              ('tom-phone', now() + interval '1 day', 'token-tom-phone', 'tom'),
              ('mia-phone', now() + interval '1 day', 'token-mia-phone', 'mia'),
              ('ben-phone', now() + interval '1 day', 'token-ben-phone', 'ben')
          `;

          const told = yield* Effect.forkChild(
            Stream.runCollect(Stream.take(yield* Sessions.listen, 6)),
            { startImmediately: true },
          );

          const refused = {
            none: yield* outcome([]),
            two: yield* outcome(["--all", "--school", amSee]),
            unknownAccount: yield* outcome(["--account", "lea"]),
            unknownSchool: yield* outcome(["--school", "am-meer"]),
          };

          const counted = yield* outcome(["--school", amSee]);
          const afterCount = yield* left;
          const school = yield* outcome(["--school", amSee, "--confirm"]);
          const afterSchool = yield* left;
          const dueAfterSchool = yield* due;
          const accountCounted = yield* outcome(["--account", "mia"]);
          const account = yield* outcome(["--account", "mia", "--confirm"]);
          const afterAccount = yield* left;
          const dueAfterAccount = yield* due;

          // Kai signed up but never made a key, so ending his sessions makes nothing due.
          yield* sql`
            insert into auth_user (id, name, email, "emailVerified")
            values ('kai', '', 'kai@example.org', true)
          `;

          yield* sql`
            insert into auth_session (id, "expiresAt", token, "userId")
            values ('kai-phone', now() + interval '1 day', 'token-kai-phone', 'kai')
          `;

          const keyless = yield* outcome(["--account", "kai", "--confirm"]);
          const all = yield* outcome(["--all", "--confirm"]);

          expect({
            refused,
            counted,
            afterCount,
            school,
            afterSchool,
            dueAfterSchool,
            accountCounted,
            account,
            afterAccount,
            dueAfterAccount,
            keyless,
            all,
            afterAll: yield* left,
            dueAfterAll: yield* due,
            told: [...(yield* Fiber.join(told))].toSorted(),
            wipes: yield* sql`select 1 from deleted_session`,
            printed: yield* TestConsole.logLines,
          }).toEqual({
            refused: {
              none: "SessionsCommand.ScopeRequired",
              two: "SessionsCommand.ScopeRequired",
              unknownAccount: "AccountLookup.UnknownAccount",
              unknownSchool: "Schools.UnknownSchool",
            },
            counted: "SessionsCommand.NotConfirmed",
            afterCount: [
              "ben-phone",
              "lena-laptop",
              "lena-phone",
              "lena-tablet",
              "mia-phone",
              "tom-phone",
            ],
            school: "ok",
            afterSchool: ["ben-phone", "lena-tablet", "mia-phone"],
            dueAfterSchool: [],
            accountCounted: "SessionsCommand.NotConfirmed",
            account: "ok",
            afterAccount: ["ben-phone", "lena-tablet"],
            dueAfterAccount: [
              { account: "mia", ended: [yield* tokenHash("token-mia-phone")], drop: true },
            ],
            keyless: "ok",
            all: "ok",
            afterAll: ["lena-tablet"],
            dueAfterAll: [
              { account: "mia", ended: [yield* tokenHash("token-mia-phone")], drop: true },
            ],
            told: ["ben-phone", "kai-phone", "lena-laptop", "lena-phone", "mia-phone", "tom-phone"],
            // No session ended this way tells its device to wipe itself.
            wipes: [],
            printed: [
              `Ending them ends 3 sessions of 2 accounts at am-see. ${tomsCard}. ${keysStay}`,
              [`Ended 3 sessions of 2 accounts at am-see. ${tomsCard}.`, closing].join("\n"),
              `Ending them ends 1 session of 1 account (account mia), and makes its key renewal due.`,
              ["Ended 1 session of 1 account (account mia).", closing, renewal].join("\n"),
              ["Ended 1 session of 1 account (account kai).", closing].join("\n"),
              ["Ended 1 session of 1 account, every account's.", closing].join("\n"),
            ],
          });
        }),
    );
  });
});

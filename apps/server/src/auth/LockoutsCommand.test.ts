import { describe, expect, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { LockoutsCommand } from "./LockoutsCommand.ts";
import { Sessions } from "./Sessions.ts";

const cli = (args: ReadonlyArray<string>) =>
  Command.runWith(
    Command.make("console").pipe(
      Command.withSubcommands([
        Command.make("accounts").pipe(Command.withSubcommands(LockoutsCommand.commands)),
      ]),
    ),
    { version: "test" },
  )(["accounts", ...args]);

/** The tag `args` fail with, or `ok`. */
const outcome = (args: ReadonlyArray<string>) =>
  cli(args).pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error._tag)),
  );

const closing =
  "Its open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each device keeps its entries and unsent changes, and says the account is locked when it tries to sign in. Every way in refuses until `accounts unlock`.";

/** Lena's sessions and lock. */
const lenas = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly sessions: number; readonly reason: string | null }>`
    select
      (select count(*)::int from auth_session where "userId" = 'lena') as sessions,
      (select reason from account_lockout where account_id = 'lena') as reason
  `;

  return row;
});

describe.skipIf(Postgres18.socket === null)("LockoutsCommand on PostgreSQL 18", () => {
  layer(SchoolTesting.database)((it) => {
    it.effect(
      "locks an account after a dry run, ends its sessions, lists the lock and unlocks it",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* SchoolTesting.account("lena");
          yield* SchoolTesting.account("ben");

          yield* sql`
            insert into auth_session (id, "expiresAt", token, "userId") values
              ('lena-laptop', now() + interval '1 day', 'token-lena-laptop', 'lena'),
              ('lena-phone', now() + interval '1 day', 'token-lena-phone', 'lena'),
              ('ben-phone', now() + interval '1 day', 'token-ben-phone', 'ben')
          `;

          const told = yield* Effect.forkChild(
            Stream.runCollect(Stream.take(yield* Sessions.listen, 2)),
            { startImmediately: true },
          );

          const refused = {
            unknownAccount: yield* outcome(["lock", "--account", "lea", "--reason", "incident-1"]),
            // A reason is a tag, so a student's name can't end up in the database or the output.
            sentence: yield* outcome(["lock", "--account", "lena", "--reason", "Lena B."]),
          };

          const lockLena = (...flags: ReadonlyArray<string>) =>
            outcome(["lock", "--account", "lena", "--reason", ...flags]);

          const counted = yield* lockLena("incident-1");
          const afterCount = yield* lenas;
          const locked = yield* lockLena("incident-1", "--confirm");
          const lockedAgain = yield* lockLena("incident-2", "--confirm");
          const listed = yield* outcome(["locked"]);
          const afterLock = yield* lenas;
          const unlockCounted = yield* outcome(["unlock", "--account", "lena"]);
          const unlocked = yield* outcome(["unlock", "--account", "lena", "--confirm"]);
          const unlockedAgain = yield* outcome(["unlock", "--account", "lena", "--confirm"]);
          const listedNone = yield* outcome(["locked"]);

          const [ben] = yield* sql`select 1 from auth_session where "userId" = 'ben'`;

          expect({
            refused,
            counted,
            afterCount,
            locked,
            lockedAgain,
            listed,
            afterLock,
            unlockCounted,
            unlocked,
            unlockedAgain,
            listedNone,
            afterUnlock: yield* lenas,
            told: [...(yield* Fiber.join(told))].toSorted(),
            bens: ben === undefined ? 0 : 1,
            wipes: yield* sql`select 1 from deleted_session`,
            // Without the help a refused flag prints, with each lock's time as `<time>` and the
            // sweep's day for it as `<day>`.
            printed: (yield* TestConsole.logLines)
              .map((line) =>
                String(line)
                  .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<time>")
                  .replaceAll(/deletion \d{4}-\d\d-\d\d/gu, "deletion <day>"),
              )
              .filter((line) => !line.startsWith("DESCRIPTION")),
          }).toEqual({
            refused: { unknownAccount: "AccountLookup.UnknownAccount", sentence: "ShowHelp" },
            counted: "LockoutsCommand.NotConfirmed",
            afterCount: { sessions: 2, reason: null },
            locked: "ok",
            lockedAgain: "ok",
            listed: "ok",
            afterLock: { sessions: 0, reason: "incident-1" },
            unlockCounted: "LockoutsCommand.NotConfirmed",
            unlocked: "ok",
            unlockedAgain: "ok",
            listedNone: "ok",
            afterUnlock: { sessions: 0, reason: null },
            told: ["lena-laptop", "lena-phone"],
            bens: 1,
            // A lock tells no device to wipe itself.
            wipes: [],
            printed: [
              "Locking lena refuses every way in until `accounts unlock`, and ends 2 sessions of 1 account (account lena).",
              [
                "Locked lena, reason incident-1.",
                "Ended 2 sessions of 1 account (account lena).",
                closing,
              ].join("\n"),
              [
                "lena is locked already, since <time>, reason incident-1.",
                "Ended 0 sessions of 0 accounts (account lena).",
                closing,
              ].join("\n"),
              "lena  since <time>, reason incident-1, deletion <day>, mail unsent",
              "Unlocking lena, locked since <time>, reason incident-1, lets every way in sign in again.",
              "Unlocked lena. Its devices sign in as before, then send what waited.",
              "lena isn't locked.",
              "No account is locked.",
            ],
          });
        }),
    );
  });
});

import { describe, expect, layer } from "@effect/vitest";
import { SyncEpoch } from "@stu/sync/server";
import { Postgres18 } from "@stu/sync/testing";
import * as Command from "effect/cli/Command";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestConsole from "effect/testing/TestConsole";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { RestoreCommand } from "./RestoreCommand.ts";

const cli = (args: ReadonlyArray<string>) =>
  Command.runWith(Command.make("console").pipe(Command.withSubcommands([RestoreCommand.command])), {
    version: "test",
  })(["restore", ...args]);

/** What a step answered, or the tag of its failure. */
const outcome = <A, E extends { readonly _tag: string }, R>(step: Effect.Effect<A, E, R>) =>
  Effect.match(step, { onSuccess: () => "done", onFailure: ({ _tag }) => _tag });

describe.skipIf(Postgres18.socket === null)("RestoreCommand on PostgreSQL 18", () => {
  layer(SchoolTesting.database)((it) => {
    it.effect.each([
      { days: 6, lost: "no, devices send them again" },
      { days: 8, lost: "yes, those made after the backup and more than 7 days ago" },
    ])(
      "$days days after the backup, the server stays closed until the operator read what is lost",
      ({ days, lost }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const now = yield* DateTime.now;
          const made = DateTime.subtract(now, { days });
          yield* sql`truncate auth_user, space cascade`;
          yield* SchoolTesting.account("lena");
          yield* SchoolTesting.account("tom");
          yield* sql`
            insert into space (id, kind, parent_id)
            values ('igs', 'school', null), ('leer', 'school', null),
              ('n1', 'notebook', 'igs'), ('n2', 'notebook', 'igs')
          `;
          yield* sql`
            insert into school_access (account_id, school_id, notebook_id)
            values ('lena', 'igs', 'n1'), ('tom', 'igs', 'n2')
          `;
          expect(yield* outcome(cli(["open"]))).toBe("RestoreCommand.NotClosed");

          // Writes the row anew, as a dump written back does.
          yield* sql`update sync_epoch set id = id`;
          yield* SyncEpoch.start(Option.some(made));
          const noticed = yield* sql`select * from restore_start order by started_at`;

          // Calder repeats a failed deploy: no second epoch, the 35 days stay, and so do the facts.
          for (const heartbeat of [Option.some(now), Option.none()]) {
            expect(yield* SyncEpoch.start(heartbeat)).toBe(false);
            expect(yield* outcome(RestoreCommand.requireOpen)).toBe("RestoreCommand.Refused");
          }

          expect(yield* sql`select * from restore_start order by started_at`).toEqual(noticed);
          expect(yield* outcome(cli(["open"]))).toBe("RestoreCommand.NotConfirmed");
          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("RestoreCommand.Refused");
          expect(yield* TestConsole.logLines).toContain(
            [
              `Backup made: ${DateTime.formatIso(made)}`,
              `Changes lost for good: ${lost}`,
              // Noticed without `DeletionRepeat`, as by the release before the list.
              "Deletions repeated: no",
              "Accounts at igs: 2",
              "Accounts at leer: 0",
            ].join("\n"),
          );

          yield* cli(["open", "--confirm"]);

          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("done");

          // The opening holds for this restore only, so the next one closes the server again.
          yield* sql`update sync_epoch set id = id`;
          expect(yield* outcome(cli(["open", "--confirm"]))).toBe("RestoreCommand.NotNoticed");
          yield* SyncEpoch.start(Option.some(made));
          expect(yield* outcome(RestoreCommand.requireOpen)).toBe("RestoreCommand.Refused");
          yield* cli(["open", "--confirm"]);
        }),
    );
  });
});

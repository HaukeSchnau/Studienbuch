import { describe, expect, layer } from "@effect/vitest";
import { Postgres18 } from "@stu/sync/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { DatabaseTesting } from "../infra/database/DatabaseTesting.ts";
import { KeyStoreTesting } from "../keys/KeyStoreTesting.ts";
import { SchoolTesting } from "../school/SchoolTesting.ts";
import { AccountLock } from "./AccountLock.ts";
import { Containment } from "./Containment.ts";
import { Deletion } from "./Deletion.ts";
import { InstructedDeletion } from "./InstructedDeletion.ts";

const { signedIn } = KeyStoreTesting;

/** An account signed in on its browser and its phone. Answers the phone's session. */
const twoDevices = (account: string) =>
  Effect.gen(function* () {
    yield* SchoolTesting.account(account);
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

describe.skipIf(Postgres18.socket === null)("InstructedDeletion on PostgreSQL 18", () => {
  layer(Layer.mergeAll(SchoolTesting.database, Deletion.ended))((it) => {
    // docs/internals/sign-up-locks.md: each takes the account's lock first, so whichever comes
    // second sees the other's commit, and neither deadlocks.
    it.effect(
      "a deletion on instruction queues on the account's lock with an operator's device removal and with Konto löschen, and records only a deletion it made",
      () =>
        Effect.gen(function* () {
          const removal = (account: string, phone: string) =>
            Effect.as(Containment.removeDevices(account, [phone]), "removed");

          const ordered = (account: string, consoleFirst: boolean) =>
            Effect.gen(function* () {
              const phone = yield* twoDevices(account);
              const removing = removal(account, phone);
              const deleting = InstructedDeletion.run(account, instruction(account));

              return consoleFirst
                ? yield* queued(account, deleting, removing)
                : yield* queued(account, removing, deleting);
            });

          // The app's deletion guards with a fresh sign-in, which runs under the same lock.
          const app = (account: string, consoleFirst: boolean) =>
            Effect.gen(function* () {
              yield* twoDevices(account);
              const fromApp = Effect.as(Deletion.run(account), "deleted by the app");
              const deleting = InstructedDeletion.run(account, instruction(account));

              return consoleFirst
                ? yield* queued(account, deleting, fromApp)
                : yield* queued(account, fromApp, deleting);
            });

          const sql = yield* SqlClient.SqlClient;

          expect({
            removalFirst: yield* ordered("pia", false),
            deletionFirst: yield* ordered("rob", true),
            appFirst: yield* app("uli", false),
            instructionFirst: yield* app("vera", true),
            recorded: yield* sql`select instruction from instructed_deletion order by instruction`,
          }).toEqual({
            removalFirst: ["removed", { sessions: 1 }],
            deletionFirst: [{ sessions: 2 }, "WaysIn.Gone"],
            appFirst: ["deleted by the app", "AccountLookup.UnknownAccount"],
            instructionFirst: [{ sessions: 2 }, "deleted by the app"],
            recorded: [
              { instruction: "IGS pia" },
              { instruction: "IGS rob" },
              { instruction: "IGS vera" },
            ],
          });
        }),
    );

    it.effect(
      "keeps a record through the end of the sixth year after its deletion's, by Germany's calendar",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          // The last second of 2020 in Germany, and the first of 2021.
          yield* sql`
            insert into instructed_deletion (instruction, at, by) values
              ('in 2020', '2020-12-31T22:59:59Z', 'hauke'),
              ('in 2021', '2020-12-31T23:00:00Z', 'hauke')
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

/**
 * "Konto löschen" from the console on the school's instruction (`accounts delete`), for a student
 * who can't sign in, as during a lock. The school checks the student's identity (Art. 12(6)). The
 * record keeps the instruction's reference, the time and the operator, never the account.
 */
import { School } from "@stu/core";
import * as CliError from "effect/cli/CliError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Sessions } from "../auth/Sessions.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Jobs } from "../infra/jobs/Jobs.ts";
import { SchoolExit } from "../school/SchoolExit.ts";
import { AccountLookup } from "./AccountLookup.ts";
import { Deletion } from "./Deletion.ts";

export * as InstructedDeletion from "./InstructedDeletion.ts";

/** Testers share the demo accounts, which "Konto löschen" refuses too. */
export class DemoAccount extends Schema.TaggedError<
  DemoAccount,
  { readonly brand: unique symbol }
>()("InstructedDeletion.DemoAccount", { account: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.account} is a demo account, which testers share and nobody deletes.`;
  }
}

/** Fails for a demo account, which `run` refuses, so the dry run says so before it counts. */
export const refuseDemo = Effect.fn("InstructedDeletion.refuseDemo")(function* (account: string) {
  if (yield* DemoAccounts.isDemo(account)) return yield* DemoAccount.make({ account });
});

/** Who asked, and who ran it. */
export interface Instruction {
  /** The reference of the school's instruction in Textform, such as its date and file number. */
  readonly reference: string;
  readonly by: string;
}

/**
 * Deletes the account as "Konto löschen" does and records `instruction` in its transaction, under
 * the account's lock, so a record exists exactly when the deletion committed. The console serves
 * no device, so ended sessions reach the serving processes by `NOTIFY`. A gone account is unknown.
 */
export const run = Effect.fn("InstructedDeletion.run")(function* (
  account: string,
  instruction: Instruction,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* refuseDemo(account);

  const ended = yield* PubSub.unbounded<string>();
  const heard = yield* PubSub.subscribe(ended);
  const recorded = yield* Ref.make(false);

  // `Deletion.run` runs it under the account's lock, and only while the account is still there.
  const record = Effect.andThen(
    sql`
      insert into instructed_deletion (instruction, by)
      values (${instruction.reference}, ${instruction.by})
    `,
    Ref.set(recorded, true),
  );

  yield* Deletion.run(account, record).pipe(Effect.provideService(Deletion.Ended, ended));

  const sessions = yield* PubSub.takeUpTo(heard, Number.POSITIVE_INFINITY);
  // The deletion committed, so a failed announcement leaves the sessions to their next check.
  yield* Sessions.notify(sessions).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("A deletion's ended sessions weren't announced").pipe(
        Effect.annotateLogs({ sessions: sessions.length, failure: Jobs.failureTag(cause) }),
      ),
    ),
  );

  if (!(yield* Ref.get(recorded))) {
    return yield* AccountLookup.UnknownAccount.make({ account: Option.some(account) });
  }

  return { sessions: sessions.length };
}, Effect.scoped);

/**
 * Deletes the records whose six years are over at `now`: kept through the end of the sixth year
 * after the deletion's, by Germany's calendar, as the Löschbestätigung keeps its own. Answers how
 * many went.
 */
export const forget = Effect.fn("InstructedDeletion.forget")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const year = School.today(undefined, DateTime.toEpochMillis(now)).year;

  const gone = yield* sql`
    delete from instructed_deletion
    where extract(year from at at time zone ${School.defaultTimeZone}) + ${SchoolExit.recordYears} < ${year}
    returning 1
  `;

  if (gone.length > 0) {
    yield* Effect.logInfo("Deleted the records of instructed deletions past their retention").pipe(
      Effect.annotateLogs({ records: gone.length }),
    );
  }

  return gone.length;
});

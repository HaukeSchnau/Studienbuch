/**
 * A school's instruction to delete a student's data (`accounts delete`), for one who can't sign in,
 * as during a lock. The school checks identity (Art. 12(6)), and covers its own part only (legal,
 * 12.12.). The record keeps the instruction's reference, the school, the time and the operator,
 * never the account.
 */
import { School } from "@stu/core";
import * as CliError from "effect/cli/CliError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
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
 * Deletes the account's part at the school, and the whole account when it was its last school
 * (`Deletion.atSchool`), and records `instruction` in that transaction, so a record exists exactly
 * when the deletion committed. Answers whether the account went, and how many sessions that ended.
 * A gone account is unknown, and a school it isn't at refused.
 */
export const run = Effect.fn("InstructedDeletion.run")(function* (
  account: string,
  school: School.Id,
  instruction: Instruction,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* refuseDemo(account);

  const record = sql`
    insert into instructed_deletion (instruction, school_id, by)
    values (${instruction.reference}, ${school}, ${instruction.by})
  `;

  const deleted = yield* Deletion.atSchool(account, school, { also: record });

  if (Option.isNone(deleted)) {
    return yield* AccountLookup.UnknownAccount.make({ account: Option.some(account) });
  }

  return deleted.value;
});

/** Whether a deletion on the school's instruction is on record, which the letter names. */
export const recordedFor = Effect.fn("InstructedDeletion.recordedFor")(function* (
  school: School.Id,
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql`select 1 from instructed_deletion where school_id = ${school} limit 1`;

  return found !== undefined;
});

/**
 * Deletes the records whose six years are over at `now`, as the Löschbestätigung keeps its own
 * (`SchoolExit.keptThrough`). Answers how many went.
 */
export const forget = Effect.fn("InstructedDeletion.forget")(function* (now: DateTime.Utc) {
  const sql = yield* SqlClient.SqlClient;
  const year = School.today(undefined, DateTime.toEpochMillis(now)).year;

  // `exact` is the key's instant to the microsecond, which a `Date` cuts to the millisecond.
  const past = (yield* sql<{
    readonly instruction: string;
    readonly at: Date;
    readonly exact: string;
  }>`
    select instruction, at, at::text as exact from instructed_deletion
  `).filter(({ at }) => SchoolExit.keptThrough(at) < year);

  if (past.length === 0) return 0;

  const gone = yield* sql`
    delete from instructed_deletion
    where ${sql.or(past.map(({ instruction, exact }) => sql`(instruction = ${instruction} and at = ${exact}::timestamptz)`))}
    returning 1
  `;

  yield* Effect.logInfo("Deleted the records of instructed deletions past their retention").pipe(
    Effect.annotateLogs({ records: gone.length }),
  );

  return gone.length;
});

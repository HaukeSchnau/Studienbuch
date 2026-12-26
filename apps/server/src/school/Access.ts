/**
 * Zugang: admitting an account to a school. One transaction creates the account's notebook there,
 * makes the account its owner and a reader of the school, and writes the first course choice
 * through `enrollment.set`, so the server applies a device's rules. A confirmed sign-up with an
 * access code admits through it, and so do the console, the demo seed and the dev shortcuts.
 */
import { Enrollment, Notebook, School } from "@stu/core";
import { Spaces, SyncWriter } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountLock } from "../account/AccountLock.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { Notebooks } from "../sync/Notebooks.ts";
import { Schools } from "./Schools.ts";

export * as Access from "./Access.ts";

export class UnknownSchool extends Schema.TaggedError<
  UnknownSchool,
  { readonly brand: unique symbol }
>()("Access.UnknownSchool", { school: Schema.String }) {}

/**
 * A demo account gets into the demo school only. Everyone who holds beta's review password signs
 * in to it, so it must never read a real school's data.
 */
export class DemoAccount extends Schema.TaggedError<
  DemoAccount,
  { readonly brand: unique symbol }
>()("Access.DemoAccount", { school: Schema.String }) {}

/**
 * An account is at one school at a time: every screen of the app reads the notebook of one school,
 * so entries at a second one would be out of the student's sight, and out of their export.
 */
export class OtherSchool extends Schema.TaggedError<
  OtherSchool,
  { readonly brand: unique symbol }
>()("Access.OtherSchool", { school: Schema.String, admittedTo: Schema.String }) {
  override get [CliError.userMessage]() {
    return `The account already has access to ${this.admittedTo}, and an account is at one school at a time. For ${this.school} it needs an account of its own, or its access to ${this.admittedTo} to end first.`;
  }
}

export interface Admission {
  readonly notebook: Notebook.Id;
  /** `false` when the account already had access, which the call then left as it was. */
  readonly created: boolean;
}

/**
 * Writes the notebook's course choice for the choice's term with `enrollment.set`'s rules, unless
 * the notebook already chose for that term. Answers whether it wrote.
 */
export const enroll = Effect.fn("Access.enroll")(function* (
  notebook: Notebook.Id,
  choice: Schools.Choice,
) {
  const sql = yield* SqlClient.SqlClient;
  const writer = yield* SyncWriter.Service;

  const chosen = yield* sql`
    select 1 from sync_row
    where space_id = ${notebook} and tbl = ${Enrollment.Row.name} and id = ${choice.termId}
      and data is not null
  `;

  if (chosen.length > 0) return false;

  yield* writer.write(
    notebook,
    Enrollment.set.writes,
    Enrollment.choose({ notebook, ...choice }, Enrollment.open),
  );

  return true;
});

/**
 * Admits the account with its first course choice, or answers its notebook there with its
 * memberships restored. Admissions of one account hold its lock exclusively (`AccountLock`), so it
 * never gets two notebooks. A refused choice, another school for a demo account, or a second school
 * for any account, admits nothing. The notebook's id is random unless the demo seed names it.
 */
export const admit = Effect.fn("Access.admit")(function* (
  account: string,
  school: School.Id,
  choice: Option.Option<Schools.Choice>,
  named?: Notebook.Id,
) {
  const sql = yield* SqlClient.SqlClient;
  const spaces = yield* Spaces.Service;
  const crypto = yield* Crypto.Crypto;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // The school before the account, so a publish keeps this admission waiting before it holds
      // what the account's pushes wait for. A caller that locks anything later in the order
      // before this holds the school first (docs/internals/sign-up-locks.md).
      yield* Schools.holdSpaces(school, "share");

      if (!(yield* AccountLock.hold(account, "update"))) {
        return yield* Effect.die(`The account ${account} doesn't exist`);
      }

      if (school !== DemoSchool.id && (yield* DemoAccounts.isDemo(account))) {
        return yield* DemoAccount.make({ school });
      }

      const accesses = yield* sql<{ readonly school: string; readonly notebook: string }>`
        select school_id as school, notebook_id as notebook from school_access
        where account_id = ${account} order by admitted_at
      `;

      const admitted = accesses.find((access) => access.school === school);

      if (admitted !== undefined) {
        const notebook = Notebook.Id.make(admitted.notebook);
        // An account that left the school gets its memberships, and with them its courses, back.
        yield* spaces.addMember(notebook, account, "owner");
        yield* spaces.addMember(school, account, "reader");

        return { notebook, created: false } satisfies Admission;
      }

      const [space] = yield* sql<{ readonly kind: string }>`
        select kind from space where id = ${school}
      `;

      if (space?.kind !== School.Space.name) return yield* UnknownSchool.make({ school });

      const [elsewhere] = accesses;

      if (elsewhere !== undefined) {
        return yield* OtherSchool.make({ school, admittedTo: elsewhere.school });
      }

      const notebook = named ?? Notebook.Id.make(yield* Effect.orDie(crypto.randomUUIDv4()));
      yield* Notebooks.create(notebook, school);

      yield* sql`
        insert into school_access (account_id, school_id, notebook_id)
        values (${account}, ${school}, ${notebook})
      `;

      yield* spaces.addMember(notebook, account, "owner");
      yield* spaces.addMember(school, account, "reader");

      if (Option.isSome(choice)) yield* enroll(notebook, choice.value);

      return { notebook, created: true } satisfies Admission;
    }),
  );
});

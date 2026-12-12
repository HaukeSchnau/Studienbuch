/**
 * `console accounts`: one account's state (`show`), its containment (`remove`, `lock`, `unlock`,
 * `locked`), its deletion on the school's instruction (`delete`) and the 13-month sweep
 * (`inactive`). Everything here prints ids, kinds, times and counts.
 */
import { DateText, School } from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { LockoutsCommand } from "../auth/LockoutsCommand.ts";
import { Schools } from "../school/Schools.ts";
import { AccountLookup } from "./AccountLookup.ts";
import { AccountReport } from "./AccountReport.ts";
import { InactiveAccounts } from "./InactiveAccounts.ts";
import { InstructedDeletion } from "./InstructedDeletion.ts";

export * as AccountsCommand from "./AccountsCommand.ts";

const show = Effect.fn("AccountsCommand.show")(
  function* (flags: Parameters<typeof AccountLookup.named>[0]) {
    const account = yield* AccountLookup.find(yield* AccountLookup.named(flags));

    yield* Console.log(AccountReport.lines(yield* AccountReport.of(account)).join("\n"));
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

/** "1 session", "2 sessions". */
const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * What the operator matches against the school's instruction before `--confirm`, as legal asked
 * (12.12.): each school by id and published name, the sign-up date, and whether an address exists.
 */
const toMatch = Effect.fn("AccountsCommand.toMatch")(function* (report: AccountReport.Report) {
  const schools = yield* Effect.forEach(
    report.schools,
    ({ school }) =>
      Effect.map(Schools.row(School.Id.make(school)), (row) =>
        Option.match(row, {
          onNone: () => `  Schule: ${school} (no published name)`,
          onSome: ({ name }) => `  Schule: ${school} (${name})`,
        }),
      ),
    { concurrency: 1 },
  );

  const signedUp = School.today(undefined, DateTime.toEpochMillis(report.account.createdAt));

  return [
    "Match it against the instruction before --confirm:",
    ...(schools.length === 0 ? ["  Schule: keine"] : schools),
    `  Angemeldet am ${DateText.numeric(signedUp)}`,
    `  Adresse: ${report.account.address === "none" ? "nein" : "ja"}`,
    schools.length === 0
      ? "The account is at no school, so no instruction can name it. Ask the school again and delete nothing."
      : "The school that instructed must be among these. If it isn't, ask it again and delete nothing.",
  ];
});

const deleteAccount = Effect.fn("AccountsCommand.delete")(
  function* (options: {
    readonly account: string;
    readonly instruction: string;
    readonly by: string;
    readonly confirm: boolean;
  }) {
    const { account, instruction, by } = options;
    yield* InstructedDeletion.refuseDemo(account);
    const report = yield* AccountReport.of(yield* AccountLookup.byId(account));

    if (!options.confirm) {
      yield* Console.log(
        [
          ...AccountReport.lines(report),
          `Deleting ${account} on the school's instruction ${instruction} deletes it as "Konto löschen" does: its notebooks at ${counted(report.schools.length, "school", "schools")}, its ${counted(report.ways.devices.length, "session", "sessions")}, passkeys, Notfallkarte and keys.`,
          ...(yield* toMatch(report)),
          `It records the instruction, the time and ${by}, not the account.`,
        ].join("\n"),
      );

      return yield* LockoutsCommand.NotConfirmed.make();
    }

    const { sessions } = yield* InstructedDeletion.run(account, { reference: instruction, by });

    yield* Console.log(
      [
        `Deleted ${account} on the school's instruction ${instruction}, recorded with the time and ${by}.`,
        `Ended ${counted(sessions, "session", "sessions")}. Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each of those devices wipes its entries and unsent changes when it connects again, and opens at the start. Devices signed out before, as by a lock, keep their copy.`,
      ].join("\n"),
    );
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

/** A text an operator must give, such as a reference or their own name. */
const given = Schema.Trim.check(Schema.isNonEmpty());

export const command = Command.make("accounts").pipe(
  Command.withDescription(
    "Accounts: their state, their containment in an incident, and their deletion on a school's instruction or after 13 months away",
  ),
  Command.withSubcommands([
    Command.make("show", AccountLookup.flags, show).pipe(
      Command.withDescription(
        "Prints an account's lock, deletion day, schools, sessions, passkeys, Notfallkarte and key state, as ids, times and counts",
      ),
    ),
    ...LockoutsCommand.commands,
    Command.make(
      "delete",
      {
        account: Flag.String("account").pipe(
          Flag.withDescription("The account's id, as the student's device shows it under Diagnose"),
        ),
        instruction: Flag.String("instruction").pipe(
          Flag.withSchema(given),
          Flag.withDescription(
            "The reference of the school's instruction in Textform, such as its date and file number, never a name or an address. It is recorded",
          ),
        ),
        by: Flag.String("by").pipe(
          Flag.withSchema(given),
          Flag.withDescription("Who runs it, which is recorded"),
        ),
        confirm: Flag.Boolean("confirm").pipe(
          Flag.withDescription("Goes ahead. Without it, the command only says what it would do"),
          Flag.withDefault(false),
        ),
      },
      deleteAccount,
    ).pipe(
      Command.withDescription(
        'Deletes an account as "Konto löschen" does, only on its school\'s instruction in Textform, also while it is locked. The school checked who asked; the student names the account by the id under Diagnose. Records the instruction, the time and the operator',
      ),
    ),
    InactiveAccounts.command,
  ]),
);

/**
 * `console school`: what happens to a school as a whole. `wipe` deletes what it published before
 * it signed its AVV (`SchoolWipe`). `exit` records, shows and cancels the end of its contract,
 * exports the data the school gets back and, on its request, its account data (`SchoolExport`),
 * and on its day deletes the school (`SchoolExit`).
 */
import { CivilTime, Studienbuch } from "@stu/core";
import { SyncServer } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { InstructedDeletion } from "../account/InstructedDeletion.ts";
import { DeletionList } from "../restore/DeletionList.ts";
import { AccessCommand } from "./AccessCommand.ts";
import { SchoolExit } from "./SchoolExit.ts";
import { SchoolExport } from "./SchoolExport.ts";
import { Schools } from "./Schools.ts";
import { SchoolWipe } from "./SchoolWipe.ts";

export * as SchoolCommand from "./SchoolCommand.ts";

/** A day flag names no date. */
export class BadDay extends Schema.TaggedError<BadDay, { readonly brand: unique symbol }>()(
  "SchoolCommand.BadDay",
  { flag: Schema.String, text: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `--${this.flag} takes a day such as 2027-07-31, not ${this.text}`;
  }
}

/** Without `--confirm`, the deletion only counts. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("SchoolCommand.NotConfirmed", { school: Schema.String, endsOn: Schema.String }) {
  override get [CliError.userMessage]() {
    return `Nothing was deleted. To delete all of this from ${this.endsOn} on, run it again with --confirm.`;
  }
}

const decodeDate = Schema.decodeUnknownOption(CivilTime.PlainDate);

const dayOf = (flag: string, text: string) =>
  Option.match(decodeDate(text), {
    onNone: () => BadDay.make({ flag, text }),
    onSome: (day) => Effect.succeed(day),
  });

const recordExit = Effect.fn("SchoolCommand.recordExit")(
  function* (options: {
    readonly school: string;
    readonly choice: SchoolExit.Choice;
    readonly instructedOn: string;
    readonly endsOn: string;
    readonly earlier: boolean;
    readonly by: string;
  }) {
    const school = yield* Schools.idOf(options.school);

    const instruction = {
      choice: options.choice,
      instructedOn: yield* dayOf("instructed-on", options.instructedOn),
      endsOn: yield* dayOf("ends-on", options.endsOn),
      earlier: options.earlier,
      by: yield* AccessCommand.operator(options.by),
    };

    const moved = yield* SchoolExit.record(school, instruction);

    yield* Effect.logInfo(moved ? "A school's exit was changed" : "A school's exit was recorded", {
      school,
      by: instruction.by,
    });

    const data =
      instruction.choice === "return" ? "hands its data back, then deletes it" : "deletes its data";

    yield* Console.log(
      [
        `${moved ? "Changed" : "Recorded"} ${school}'s exit: Studienbuch ${data} on ${options.endsOn}.`,
        `Its codes are refused from now on as a revoked code is, also in a sign-up under way, and its students' devices hold the day at their next sync. school exit cancel takes it back.`,
      ].join("\n"),
    );
  },
  Effect.provide(SyncServer.writers(Studienbuch.schema)),
);

/** Each run of the accounts export, one a line, or that none ran. */
const runLines = (runs: ReadonlyArray<SchoolExport.AccountsRun>) =>
  runs.length === 0
    ? ["  account data handed over: never"]
    : runs.map(
        ({ at, by, sha256, instruction }) =>
          `  account data handed over: ${at.toISOString()} by ${by}, SHA-256 ${sha256}, ${instruction === null ? "without addresses" : `with addresses, on the school's instruction ${instruction}`}`,
      );

/** The exit on record, one field a line. */
const recorded = (
  school: string,
  on: SchoolExit.Exit,
  runs: ReadonlyArray<SchoolExport.AccountsRun>,
) =>
  [
    `${school}: exit recorded by ${on.recordedBy} at ${on.recordedAt.toISOString()}`,
    `  choice: ${on.choice}`,
    `  instructed on: ${on.instructedOn}`,
    `  ends on: ${on.endsOn}`,
    `  AVV signed on: ${on.avvSignedOn ?? "none on record"}`,
    `  exported: ${on.exportedAt === null ? "no archive yet" : `${on.exportedAt.toISOString()}, SHA-256 ${on.exportSha256 ?? "?"}`}`,
    ...runLines(runs),
    `  deleting since: ${on.deletingSince?.toISOString() ?? "not started"}`,
    ...(on.deletedAt === null
      ? on.deletingSince === null
        ? []
        : [
            "  deleted: not yet. The deletion is under way; school exit delete --confirm finishes it",
          ]
      : [`  deleted: ${on.deletedAt.toISOString()} by ${on.deletedBy ?? "?"}`]),
  ].join("\n");

/**
 * Once the deletion has finished, the Löschbestätigung on standard output, so `> letter.txt` keeps
 * it as it is, and the record on standard error. A school without an AVV gets no letter.
 */
const showExit = Effect.fn("SchoolCommand.showExit")(function* (options: {
  readonly school: string;
}) {
  const school = yield* SchoolExit.schoolOf(options.school);
  const exit = yield* SchoolExit.recordOf(school);

  if (Option.isNone(exit)) return yield* Console.log(`${school}: no exit on record`);

  const runs = yield* SchoolExport.accountRuns(school);
  const instructed = yield* InstructedDeletion.recordedFor(school);
  // Set once the list was written, so the letter never names one that doesn't run.
  const { markedAt } = yield* DeletionList.standing;

  const letter = yield* SchoolExit.letter(exit.value, {
    handedOver: runs.length > 0,
    instructed,
    listed: Option.isSome(markedAt),
  });

  const record = recorded(school, exit.value, runs);

  if (Option.isSome(letter)) {
    yield* Console.error(record);

    return yield* Console.log(letter.value);
  }

  yield* Console.log(
    exit.value.deletedAt === null
      ? record
      : `${record}\n  Löschbestätigung: none, because the school signed no AVV, whose Ziffer 9 the letter confirms`,
  );
});

/** The counts, one category a line. */
const described = (counts: SchoolExit.Counts) =>
  [
    `  accounts at no other school, deleted as "Konto löschen" deletes them: ${counts.accounts}`,
    `  accounts kept at another school, which lose this school's notebook, access and memberships: ${counts.keptAccounts}`,
    `  notebooks: ${counts.notebooks}, with ${counts.notebookRows} rows`,
    `  course spaces: ${counts.courses}, and the School space; rows of school data: ${counts.schoolRows}`,
    `  codes, with their reservations: ${counts.codes}; and the AVV record`,
    `  versions of WebUntis reads: ${counts.reads}; import runs: ${counts.importRuns}; corpus exports: ${counts.corpusExports}`,
    `  command-log entries of kept accounts whose readable arguments go: ${counts.commands}`,
  ].join("\n");

const deleteExit = Effect.fn("SchoolCommand.deleteExit")(
  function* (options: { readonly school: string; readonly by: string; readonly confirm: boolean }) {
    const school = yield* SchoolExit.schoolOf(options.school);
    const by = yield* AccessCommand.operator(options.by);
    const exit = yield* SchoolExit.recordOf(school);

    if (Option.isSome(exit) && exit.value.deletedAt !== null) {
      return yield* Console.log(
        `${school} was deleted at ${exit.value.deletedAt.toISOString()}. school exit show prints the Löschbestätigung.`,
      );
    }

    if (!options.confirm) {
      const name = Option.match(yield* Schools.row(school), {
        onNone: () => school,
        onSome: (row) => `${row.name} (${school})`,
      });

      yield* Console.log(
        [
          `A deletion of ${name} deletes now:`,
          described(yield* SchoolExit.count(school)),
          ...runLines(yield* SchoolExport.accountRuns(school)),
        ].join("\n"),
      );

      return yield* Option.match(exit, {
        onNone: () => SchoolExit.NotRecorded.make({ school }),
        onSome: ({ endsOn }) => NotConfirmed.make({ school, endsOn }),
      });
    }

    const deleted = yield* SchoolExit.erase(school, by);

    yield* Console.log(
      [
        `Deleted ${school}. Nothing names it any more except its exit record. When it started, that was:`,
        ...Option.match(deleted.planned, { onNone: () => [], onSome: (it) => [described(it)] }),
        `school exit show --school ${school} prints the Löschbestätigung.`,
      ].join("\n"),
    );
  },
  Effect.provide(SyncServer.writers(Studienbuch.schema)),
);

const cancelExit = Effect.fn("SchoolCommand.cancelExit")(
  function* (options: { readonly school: string; readonly by: string }) {
    const school = yield* Schools.idOf(options.school);
    const by = yield* AccessCommand.operator(options.by);
    const cancelled = yield* SchoolExit.cancel(school);

    if (cancelled) yield* Effect.logInfo("A school's exit was cancelled", { school, by });

    yield* Console.log(
      cancelled
        ? `Cancelled ${school}'s exit. Its codes work again, and its students' devices drop the day at their next sync.`
        : `${school} has no exit on record.`,
    );
  },
  Effect.provide(SyncServer.writers(Studienbuch.schema)),
);

/** Standard output is a terminal, which the archive's bytes would garble. */
export class ToTerminal extends Schema.TaggedError<ToTerminal, { readonly brand: unique symbol }>()(
  "SchoolCommand.ToTerminal",
  {},
) {
  override get [CliError.userMessage]() {
    return "The archive is a ZIP file: send it into a file, such as `> export.zip`.";
  }
}

const exportData = Effect.fn("SchoolCommand.exportData")(function* (options: {
  readonly school: string;
}) {
  const stdio = yield* Stdio.Stdio;

  if (yield* stdio.stdoutIsTerminal) return yield* ToTerminal.make();

  const school = yield* Schools.idOf(options.school);
  const archive = yield* SchoolExport.make(school);

  yield* Stream.run(Stream.succeed(archive.bytes), stdio.stdout());
  yield* SchoolExport.recordHandedOver(school, archive);

  yield* Console.error(
    `Exported ${school}'s data: ${archive.bytes.length} bytes, SHA-256 ${archive.sha256}, which its exit now keeps.`,
  );
});

/** Addresses go out only on the school's written instruction, which `--instruction` names. */
export class Addresses extends Schema.TaggedError<Addresses, { readonly brand: unique symbol }>()(
  "SchoolCommand.Addresses",
  { withEmails: Schema.Boolean },
) {
  override get [CliError.userMessage]() {
    return this.withEmails
      ? "Addresses go out only on the school's written instruction that names them: add --instruction with its reference, such as its date and file number."
      : "--instruction names the school's instruction for --with-emails. Without --with-emails the archive holds no addresses, so leave it out.";
  }
}

const decodeInstruction = Schema.decodeUnknownOption(Schema.Trim.check(Schema.isNonEmpty()));

const exportAccounts = Effect.fn("SchoolCommand.exportAccounts")(function* (options: {
  readonly school: string;
  readonly by: string;
  readonly again: boolean;
  readonly withEmails: boolean;
  readonly instruction: Option.Option<string>;
}) {
  const stdio = yield* Stdio.Stdio;

  if (yield* stdio.stdoutIsTerminal) return yield* ToTerminal.make();

  const by = yield* AccessCommand.operator(options.by);
  const instruction = Option.flatMap(options.instruction, decodeInstruction);

  if (options.withEmails !== Option.isSome(instruction)) {
    return yield* Addresses.make({ withEmails: options.withEmails });
  }

  const school = yield* Schools.idOf(options.school);

  const run = yield* SchoolExport.handOverAccounts(
    school,
    { by, again: options.again, addresses: instruction },
    stdio.stdout(),
  );

  yield* Effect.logInfo("A school's account data was handed over", {
    school,
    by,
    addresses: options.withEmails,
  });

  yield* Console.error(
    `Exported ${school}'s account data, ${options.withEmails ? "with" : "without"} addresses: ${run.bytes} bytes, SHA-256 ${run.sha256}, now on record.`,
  );
});

const school = Flag.String("school").pipe(
  Flag.withDescription("The school's id, such as igs-lilienthal"),
);

const by = Flag.String("by").pipe(Flag.withDescription("Who records it"));

const exit = Command.make("exit").pipe(
  Command.withDescription(
    "The end of a school's contract: from `record` on its codes admit nobody and its students' devices show the day",
  ),
  Command.withSubcommands([
    Command.make(
      "record",
      {
        school,
        choice: Flag.Literals("choice", SchoolExit.Choice.literals).pipe(
          Flag.withDescription(
            "What the school chose in Textform: return hands its data back before the deletion, delete only deletes",
          ),
        ),
        instructedOn: Flag.String("instructed-on").pipe(
          Flag.withDescription(
            "The day of the school's instruction in Textform, such as 2027-06-15",
          ),
        ),
        endsOn: Flag.String("ends-on").pipe(
          Flag.withDescription(
            `The deletion day: the contract's end, at least ${SchoolExit.noticeDays} days after the instruction`,
          ),
        ),
        earlier: Flag.Boolean("earlier").pipe(
          Flag.withDescription(
            `The school asked in Textform for a deletion day sooner than ${SchoolExit.noticeDays} days after its instruction`,
          ),
          Flag.withDefault(false),
        ),
        by,
      },
      recordExit,
    ).pipe(
      Command.withDescription(
        "Records the school's exit, or moves its day or changes its choice, until the deletion starts. Its codes stop working at once",
      ),
    ),
    Command.make("show", { school }, showExit).pipe(
      Command.withDescription(
        "The school's exit on record, and once the deletion has finished, the Löschbestätigung to send",
      ),
    ),
    Command.make("cancel", { school, by }, cancelExit).pipe(
      Command.withDescription(
        "Takes the exit back until the deletion starts. The school's codes work again",
      ),
    ),
    Command.make("export", { school }, exportData).pipe(
      Command.withDescription(
        "Writes the data the school gets back to standard output as a ZIP: its School and course spaces' rows as JSON Lines, the JSON Schema and counts. Its exit keeps the archive's SHA-256; the last export counts",
      ),
    ),
    Command.make(
      "export-accounts",
      {
        school,
        by,
        again: Flag.Boolean("again").pipe(
          Flag.withDescription(
            "Another run after one on record, only for a lost file. It is recorded too",
          ),
          Flag.withDefault(false),
        ),
        withEmails: Flag.Boolean("with-emails").pipe(
          Flag.withDescription(
            "Adds each account's confirmed address, only on the school's written instruction naming them. Needs --instruction",
          ),
          Flag.withDefault(false),
        ),
        instruction: Flag.String("instruction").pipe(
          Flag.withDescription(
            "The reference of the school's written instruction for --with-emails, such as its date and file number, never an address. It is recorded with the run",
          ),
          Flag.optional,
        ),
      },
      exportAccounts,
    ).pipe(
      Command.withDescription(
        "Writes the school's account data to standard output as a ZIP, once and only on its request: its accounts with access, their notebooks and Kurswahlen as JSON Lines, and the sealed rows unchanged. Never keys, credentials or, without --with-emails, addresses. Each run is recorded, also past a cancelled exit",
      ),
    ),
    Command.make(
      "delete",
      {
        school,
        by: Flag.String("by").pipe(Flag.withDescription("Who runs the deletion")),
        confirm: Flag.Boolean("confirm").pipe(
          Flag.withDescription("Deletes. Without it, the command only counts"),
          Flag.withDefault(false),
        ),
      },
      deleteExit,
    ).pipe(
      Command.withDescription(
        "On the exit's day, deletes every account at no other school, the rest's place at it, and everything else that names the school. Run it again after a failure to finish it (docs/operations/school-exit.md)",
      ),
    ),
  ]),
);

export const command = Command.make("school").pipe(
  Command.withDescription("A school as a whole: its published data, and the end of its contract"),
  Command.withSubcommands([SchoolWipe.command, exit]),
);

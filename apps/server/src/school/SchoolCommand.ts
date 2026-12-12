/**
 * `console school`: what happens to a school as a whole. `wipe` deletes what it published before
 * it signed its AVV (`SchoolWipe`). `exit` records, shows and cancels the end of its contract
 * (`SchoolExit`), and exports the data it gets back (`SchoolExport`).
 */
import { CivilTime, Studienbuch } from "@stu/core";
import { SyncServer } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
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

    const data =
      instruction.choice === "return" ? "hands its data back, then deletes it" : "deletes its data";

    yield* Console.log(
      [
        `${moved ? "Changed" : "Recorded"} ${school}'s exit: Studienbuch ${data} on ${options.endsOn}.`,
        `Its codes answer "nicht verfügbar" from now on, and its students' devices hold the day at their next sync. school exit cancel takes it back.`,
      ].join("\n"),
    );
  },
  Effect.provide(SyncServer.writers(Studienbuch.schema)),
);

const showExit = Effect.fn("SchoolCommand.showExit")(function* (options: {
  readonly school: string;
}) {
  const school = yield* Schools.idOf(options.school);
  const exit = yield* SchoolExit.recordOf(school);

  yield* Console.log(
    Option.match(exit, {
      onNone: () => `${school}: no exit on record`,
      onSome: (on) =>
        [
          `${school}: exit recorded by ${on.recordedBy} at ${on.recordedAt.toISOString()}`,
          `  choice: ${on.choice}`,
          `  instructed on: ${on.instructedOn}`,
          `  ends on: ${on.endsOn}`,
          `  AVV signed on: ${on.avvSignedOn ?? "none on record"}`,
          `  deleting since: ${on.deletingSince?.toISOString() ?? "not started"}`,
        ].join("\n"),
    }),
  );
});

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

const exportData = Effect.fn("SchoolCommand.exportData")(
  function* (options: { readonly school: string }) {
    const stdio = yield* Stdio.Stdio;

    if (yield* stdio.stdoutIsTerminal) return yield* ToTerminal.make();

    const school = yield* Schools.idOf(options.school);
    const archive = yield* SchoolExport.make(school);

    yield* Stream.run(Stream.succeed(archive.bytes), stdio.stdout());
    yield* SchoolExport.recordHandedOver(school, archive);

    yield* Console.error(
      `Exported ${school}'s data: ${archive.bytes.length} bytes, SHA-256 ${archive.sha256}, which its exit now keeps.`,
    );
  },
  // Standard output carries the archive, so every log line goes to standard error.
  Effect.provideService(References.LogToStderr, true),
);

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
      Command.withDescription("The school's exit on record"),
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
  ]),
);

export const command = Command.make("school").pipe(
  Command.withDescription("A school as a whole: its published data, and the end of its contract"),
  Command.withSubcommands([SchoolWipe.command, exit]),
);

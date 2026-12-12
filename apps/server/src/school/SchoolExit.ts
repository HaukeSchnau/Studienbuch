/**
 * A school's exit: the school ended its contract and instructed in Textform whether its data goes
 * back to it before everything is deleted, and when. From `record` on, its codes admit nobody and
 * its members' devices hold the day (`SchoolEnd`), until `cancel` or the deletion starts.
 */
import { CivilTime, type School, SchoolEnd } from "@stu/core";
import { SyncWriter } from "@stu/sync/server";
import * as CliError from "effect/cli/CliError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { ProcessingAgreement } from "./ProcessingAgreement.ts";
import { Schools } from "./Schools.ts";

export * as SchoolExit from "./SchoolExit.ts";

/** What the school chose for its data: handed back, then deleted, or deleted only. */
export const Choice = Schema.Literals(["return", "delete"]);

export type Choice = typeof Choice.Type;

/**
 * The deletion comes at the earliest this many days after the school's instruction, unless the
 * school asks for an earlier day (the AVV's Ziffer 9, as the Urbs legal thread agreed on 12.12.).
 */
export const noticeDays = 30;

export interface Instruction {
  readonly choice: Choice;
  readonly instructedOn: CivilTime.PlainDate;
  readonly endsOn: CivilTime.PlainDate;
  /** The school asked for a deletion day sooner than {@link noticeDays} after its instruction. */
  readonly earlier: boolean;
  /** The operator who records it. */
  readonly by: string;
}

/** An exit on record. */
export interface Exit {
  readonly choice: Choice;
  /** Days as `YYYY-MM-DD`. */
  readonly avvSignedOn: string | null;
  readonly instructedOn: string;
  readonly endsOn: string;
  readonly recordedBy: string;
  readonly recordedAt: Date;
  readonly deletingSince: Date | null;
}

/** The demo school's data is invented, and nobody's to hand back or delete. */
export class InventedSchool extends Schema.TaggedError<
  InventedSchool,
  { readonly brand: unique symbol }
>()("SchoolExit.InventedSchool", {}) {
  override get [CliError.userMessage]() {
    return "The demo school never leaves: its data is invented.";
  }
}

/** The school's deletion has started, so its exit can't move or end. */
export class Deleting extends Schema.TaggedError<Deleting, { readonly brand: unique symbol }>()(
  "SchoolExit.Deleting",
  { school: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `The deletion of ${this.school} has started, so its exit can't change any more. Run the deletion to its end.`;
  }
}

/** The deletion day comes too soon after the instruction. */
export class TooSoon extends Schema.TaggedError<TooSoon, { readonly brand: unique symbol }>()(
  "SchoolExit.TooSoon",
  { endsOn: Schema.String, earliest: Schema.String, earlier: Schema.Boolean },
) {
  override get [CliError.userMessage]() {
    return this.earlier
      ? `--ends-on ${this.endsOn} comes before the instruction on ${this.earliest}.`
      : `--ends-on ${this.endsOn} is less than ${noticeDays} days after the instruction; the earliest day is ${this.earliest}. Only the school can ask for an earlier one, in Textform: then add --earlier.`;
  }
}

/** The school has an exit on record, which admits nobody and takes no wipe. */
export class Recorded extends Schema.TaggedError<Recorded, { readonly brand: unique symbol }>()(
  "SchoolExit.Recorded",
  { school: Schema.String },
) {
  override get [CliError.userMessage]() {
    return `${this.school} has an exit on record (school exit show), so it admits nobody and takes no wipe. Only \`school exit cancel\` takes the exit back.`;
  }
}

/** The school's exit, if one is on record. */
export const recordOf = Effect.fn("SchoolExit.recordOf")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  const [record] = yield* sql<Exit>`
    select choice, avv_signed_on::text as "avvSignedOn", instructed_on::text as "instructedOn",
      ends_on::text as "endsOn", recorded_by as "recordedBy", recorded_at as "recordedAt",
      deleting_since as "deletingSince"
    from school_exit where school_id = ${school}
  `;

  return Option.fromUndefinedOr(record);
});

/**
 * Fails with {@link Recorded} if the school has an exit on record. The caller holds the school's
 * lock, which `record` and `cancel` hold exclusively, so the answer holds until it commits.
 */
export const refuseRecorded = Effect.fn("SchoolExit.refuseRecorded")(function* (school: School.Id) {
  if (Option.isSome(yield* recordOf(school))) return yield* Recorded.make({ school });
});

/** Writes the School space's `SchoolEnd`, or with none removes it, on the publish's path. */
const setEnd = Effect.fn("SchoolExit.setEnd")(
  function* (school: School.Id, endsOn: Option.Option<CivilTime.PlainDate>) {
    const writer = yield* SyncWriter.Service;

    yield* writer.reconcile(
      school,
      SchoolEnd.Row,
      Option.match(endsOn, {
        onNone: () => [],
        onSome: (day) => [{ id: school, row: { endsOn: day } }],
      }),
      { covers: () => true },
    );
  },
  // The row is the schema's own, so a write it refuses is a defect.
  Effect.orDie,
);

/**
 * Records the school's exit, or moves its day or changes its choice when one is on record, until
 * the deletion starts. Its codes admit nobody from the commit on. Answers whether an exit was on
 * record before.
 */
export const record = Effect.fn("SchoolExit.record")(function* (
  school: School.Id,
  instruction: Instruction,
) {
  const sql = yield* SqlClient.SqlClient;

  if (school === DemoSchool.id) return yield* InventedSchool.make();

  const earliest = CivilTime.addDays(
    instruction.instructedOn,
    instruction.earlier ? 0 : noticeDays,
  );

  if (CivilTime.order(instruction.endsOn, earliest) < 0) {
    return yield* TooSoon.make({
      endsOn: CivilTime.format(instruction.endsOn),
      earliest: CivilTime.format(earliest),
      earlier: instruction.earlier,
    });
  }

  const now = DateTime.toDateUtc(yield* DateTime.now);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      // Exclusively, as a publish holds it: an admission that holds it shared finishes first, and
      // every later one sees the exit.
      yield* Schools.holdSpaces(school, "update");

      const before = yield* recordOf(school);

      if (Option.isSome(before) && before.value.deletingSince !== null) {
        return yield* Deleting.make({ school });
      }

      const agreement = yield* ProcessingAgreement.recordOf(school);
      const avvSignedOn = Option.getOrNull(Option.flatMapNullishOr(agreement, (it) => it.signedOn));

      yield* sql`
        insert into school_exit
          (school_id, avv_signed_on, choice, instructed_on, ends_on, recorded_by, recorded_at)
        values (
          ${school}, ${avvSignedOn}, ${instruction.choice},
          ${CivilTime.format(instruction.instructedOn)}, ${CivilTime.format(instruction.endsOn)},
          ${instruction.by}, ${now}
        )
        on conflict (school_id) do update set
          avv_signed_on = excluded.avv_signed_on, choice = excluded.choice,
          instructed_on = excluded.instructed_on, ends_on = excluded.ends_on,
          recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at
      `;

      yield* setEnd(school, Option.some(instruction.endsOn));

      return Option.isSome(before);
    }),
  );
});

/**
 * Takes the school's exit back until its deletion starts, so its codes admit again and its
 * devices drop the day. Answers whether one was on record.
 */
export const cancel = Effect.fn("SchoolExit.cancel")(function* (school: School.Id) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* Schools.holdSpaces(school, "update");

      const before = yield* recordOf(school);

      if (Option.isNone(before)) return false;

      if (before.value.deletingSince !== null) return yield* Deleting.make({ school });

      yield* sql`delete from school_exit where school_id = ${school}`;
      yield* setEnd(school, Option.none());

      return true;
    }),
  );
});

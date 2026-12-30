import { Absence, CivilTime, Course, Signature } from "@stu/core";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { AbsenceBook } from "./AbsenceBook.ts";

// What a refused absence change was, in one line for its card, built from the command's stored
// arguments and what the device still holds (sync.md, "Refusals stay visible").

export * as AbsenceRefused from "./AbsenceRefused.ts";

// The fields a line names, from any absence mutator. Each is optional, so an argument shape
// from an older or newer app still gives a line. The mutators' JSON codec stores an absent field
// as `null`, so this reads them with the same codec.
const decodeArgs = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      days: Schema.optional(CivilTime.DateRange),
      signer: Schema.optional(Absence.Signer),
      settled: Schema.optional(Schema.Boolean),
      reason: Schema.optional(Schema.String),
      courses: Schema.optional(Schema.Array(Schema.Struct({ courseId: Course.Id }))),
    }),
  ),
);

const argsOf = (rejected: Pick<Outbox.Rejected, "args">) =>
  Option.getOrElse(decodeArgs(rejected.args), () => ({
    id: undefined,
    days: undefined,
    signer: undefined,
    settled: undefined,
    reason: undefined,
    courses: undefined,
  }));

/** The absences a line reads: those the device holds, and one whose creation was refused. */
type Named = ReadonlyArray<
  Pick<AbsenceBook.Stored, "id" | "days"> & {
    readonly courses: ReadonlyArray<Pick<Absence.Missed, "courseId">>;
  }
>;

/** `absences` with a refused new absence, for the signatures that hang on it. */
export const withCreated = (
  absences: Named,
  created: Pick<Outbox.Rejected, "args"> | undefined,
): Named => {
  if (created === undefined) return absences;
  const { id, days, courses = [] } = argsOf(created);

  return id === undefined || days === undefined ? absences : [...absences, { id, days, courses }];
};

/** The reason the change's line leaves out, if the student gave one: "Verwerfen" drops the only copy. */
export const kept = (rejected: Pick<Outbox.Rejected, "args">): string | undefined => {
  const { reason } = argsOf(rejected);

  return reason === Absence.noReason ? undefined : reason;
};

const signs: ReadonlySet<string> = new Set([Absence.sign.name, Absence.classTeacherSign.name]);

/**
 * Whether a retry can work: a signature needs its absence, and one deleted elsewhere never comes
 * back.
 */
export const canRetry = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  held: Pick<AbsenceBook.Source, "absences">,
): boolean => {
  const { id } = argsOf(rejected);

  return !signs.has(rejected.name) || held.absences.some((each) => each.id === id);
};

const verbs: ReadonlyMap<string, string> = new Map([
  [Absence.record.name, "Neue Fehlzeit"],
  [Absence.enter.name, "Neue Fehlzeit"],
  [Absence.settleExam.name, "Klausur geklärt"],
  [Absence.delete.name, "Gelöscht"],
  [Absence.classTeacherSign.name, SignatureText.of("classTeacher")],
  [Absence.classTeacherUnsign.name, SignatureText.of("classTeacher")],
]);

/**
 * "Neue Fehlzeit: Mo, 7.12.", "Gelöscht: Fehlzeit Mo, 7.12.", "Unterschrift der Eltern: Fehlzeit
 * Mo, 7.12.", "Eine Änderung".
 */
export const change = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  held: Pick<AbsenceBook.Source, "courses" | "codes"> & { readonly absences: Named },
  today: CivilTime.PlainDate,
): string => {
  const args = argsOf(rejected);
  const absence = held.absences.find((each) => each.id === args.id);

  const verb =
    args.signer === undefined
      ? args.settled === false
        ? "Doch noch offen"
        : verbs.get(rejected.name)
      : SignatureText.of(AbsenceBook.whose(args.signer, absence?.courses ?? [], held));

  if (verb === undefined) return "Eine Änderung";

  const days = args.days ?? absence?.days;

  if (days === undefined) return `${verb}: eine Fehlzeit`;

  const when = AbsenceText.days(days, today);

  return rejected.name === Absence.record.name || rejected.name === Absence.enter.name
    ? `${verb}: ${when}`
    : `${verb}: Fehlzeit ${when}`;
};

const decodeSignature = Schema.decodeUnknownOption(
  Schema.toCodecJson(Schema.Struct({ signature: Signature.Drawn })),
);

/** The signature of a refused change, which no other device got. */
const drawing = (rejected: Pick<Outbox.Rejected, "args">): Option.Option<Signature.Strokes> =>
  Option.map(decodeSignature(rejected.args), ({ signature }) => signature.strokes);

/** What the cards of the absences, and the PDF, say of their refused changes. */
export const words = (
  { courses, codes, absences }: Pick<AbsenceBook.Source, "courses" | "codes" | "absences">,
  today: CivilTime.PlainDate,
): RefusedEntries.Words => ({
  change: (rejected, created) =>
    change(rejected, { courses, codes, absences: withCreated(absences, created) }, today),
  kept,
  drawing,
  holds: (id) => absences.some((each) => each.id === id),
});

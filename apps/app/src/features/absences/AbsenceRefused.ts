import { Absence, CivilTime } from "@stu/core";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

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
    }),
  ),
);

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
  held: Pick<AbsenceBook.Source, "absences" | "courses" | "codes">,
  today: CivilTime.PlainDate,
): string => {
  const args = Option.getOrElse(decodeArgs(rejected.args), () => ({
    id: undefined,
    days: undefined,
    signer: undefined,
    settled: undefined,
  }));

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

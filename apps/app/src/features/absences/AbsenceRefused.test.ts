import { expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, Notebook, Signature, Term } from "@stu/core";
import * as Schema from "effect/Schema";

import type { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceRefused } from "./AbsenceRefused.ts";

const notebook = Notebook.Id.make("nb-lena");
const id = Absence.Id.make("1b4e28ba-2fa1-41d2-883f-0016d3cca427");
const day = Schema.decodeSync(CivilTime.PlainDate)("2026-12-07");

const encodeRecord = Schema.encodeSync(Absence.record.args);
const reasonOf = Schema.decodeSync(Absence.Reason);

const held: ReadonlyArray<AbsenceBook.Stored> = [
  {
    id,
    termId: Term.Id.make("2026-1"),
    days: { start: day, end: day },
    reason: reasonOf("Krank"),
    courses: [{ courseId: Course.Id.make("ma"), lessons: [day] }],
    parentSignature: undefined,
    teacherSignatures: undefined,
    waiting: false,
  },
];

const args = Schema.encodeSync(Absence.sign.args)({
  notebook,
  id,
  signer: Absence.Parent.make({}),
  signature: {
    id: Signature.Id.make("9b2f1c1e-6c0b-4b51-9c0e-3f1f5d9b7a10"),
    strokes: Schema.decodeSync(Signature.Strokes)("M120 210l3 -2"),
    signedOn: day,
  },
});

// The sheet stores a dash for a reason nobody gave (`Absence.noReason`).
it("an absence without a reason has none on its note", () => {
  expect(AbsenceRefused.kept({ args: { id, reason: Absence.noReason } })).toBeUndefined();
});

// The absence was refused as well, so the device never held it.
it("a signature on a refused absence names its days, and the absence shows its reason", () => {
  const recorded = {
    name: Absence.record.name,
    args: encodeRecord({
      notebook,
      id,
      termId: Term.Id.make("2026-1"),
      days: { start: day, end: day },
      reason: reasonOf("Zahnarzt, Attest liegt im Sekretariat"),
      courses: [{ courseId: Course.Id.make("ma"), lessons: [day] }],
    }),
  };

  const absences = AbsenceRefused.withCreated([], recorded);
  const names = { courses: new Map([["ma", "Mathematik"]]), codes: new Map() };

  expect([
    AbsenceRefused.change({ name: Absence.sign.name, args }, { ...names, absences }, day),
    AbsenceRefused.kept(recorded),
    AbsenceRefused.kept({ args }),
  ]).toEqual([
    "Unterschrift der Eltern: Fehlzeit Mo,\u00A07.12.",
    "Zahnarzt, Attest liegt im Sekretariat",
    undefined,
  ]);
});

// Another device deleted the absence while a parent signed it on this one.
it.each([
  ["still here", held, "Unterschrift der Eltern: Fehlzeit Mo,\u00A07.12.", true],
  ["deleted since", [], "Unterschrift der Eltern: eine Fehlzeit", false],
])("a refused signature on an absence %s", (_, absences, line, canRetry) => {
  const signed = { name: Absence.sign.name, args };

  expect(
    AbsenceRefused.change(signed, { absences, courses: new Map(), codes: new Map() }, day),
  ).toBe(line);
  expect(AbsenceRefused.canRetry(signed, { absences })).toBe(canRetry);
});

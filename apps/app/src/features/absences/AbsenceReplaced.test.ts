import { expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, Signature, Term } from "@stu/core";
import * as Schema from "effect/Schema";

import type { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceReplaced } from "./AbsenceReplaced.ts";

const day = Schema.decodeSync(CivilTime.PlainDate)("2026-12-07");
const id = Absence.Id.make("1b4e28ba-2fa1-41d2-883f-0016d3cca427");
const [ma, de] = [Course.Id.make("ma"), Course.Id.make("de")];

const drawn = (digit: number, follows?: Signature.Drawn): Signature.Drawn => {
  const signature = {
    id: Signature.Id.make(`5c0d9f3e-1b2a-4c4d-8e5f-60718293a4b${String(digit)}`),
    strokes: Signature.Strokes.make("M100 100l40 0"),
    signedOn: day,
  };

  return follows === undefined ? signature : { ...signature, follows: follows.id };
};

/** The parents' signature the entry holds, and the one they gave on this device. */
const [there, here] = [drawn(1), drawn(2)];

const row: Absence.Row = {
  termId: Term.Id.make("2026-1"),
  days: { start: day, end: day },
  reason: Absence.Reason.make("Krank"),
  courses: [
    { courseId: de, lessons: [day] },
    { courseId: ma, lessons: [day] },
  ],
};

const source = (held: Absence.Row | undefined, more: Partial<AbsenceBook.Source> = {}) => ({
  terms: [],
  enrollments: [],
  school: {},
  courses: new Map([
    ["ma", "Mathematik"],
    ["de", "Deutsch"],
  ]),
  codes: new Map(),
  ofAge: false,
  ...more,
  absences: held === undefined ? [] : [{ ...held, id, waiting: false }],
});

const card = (part: ReadonlyArray<string>, lost: Absence.Row, held: AbsenceBook.Source) =>
  AbsenceReplaced.card(
    { key: { space: "nb-lena", table: Absence.Row.name, id, part, at: 0 }, row: lost },
    held,
    day,
  );

const parents = { ...row, parentSignature: here };
const about = "Unterschrift der Eltern: Fehlzeit Mo,\u00A07.12.";
const take = "Diese Unterschrift nehmen";

// A teacher signs under the parents' signature, so taking theirs back undoes what stands under it.
it.each([
  ["no teacher", {}, {}, undefined],
  [
    "one teacher",
    { teacherSignatures: { [de]: drawn(3, there) } },
    {},
    "Dann muss die Lehrkraft für Deutsch neu unterschreiben.",
  ],
  [
    "two teachers",
    { teacherSignatures: { [de]: drawn(3, there), [ma]: drawn(4, there) } },
    {},
    "Dann müssen die Lehrkräfte neu unterschreiben.",
  ],
  [
    "the class teacher",
    { classTeacherSignature: drawn(3, there) },
    {},
    "Dann muss die Klassenlehrkraft neu unterschreiben.",
  ],
  // Drawn under this very signature, so it counts again.
  ["a teacher under this one", { teacherSignatures: { [de]: drawn(3, here) } }, {}, undefined],
  [
    "a student of age",
    { teacherSignatures: { [de]: drawn(3, there) } },
    { ofAge: true },
    undefined,
  ],
] as const)("the parents' signature over %s says who signs again", (_, signed, more, hint) => {
  const held = { ...row, parentSignature: there, ...signed };

  const shown = card(["parentSignature"], parents, source(held, more));

  expect([shown.about, shown.hint, shown.take]).toEqual([about, hint, take]);
});

it.each([
  [
    "another parents' signature",
    there,
    false,
    undefined,
    "Zuerst die Eltern, dann die Lehrkräfte.",
  ],
  ["the one it was drawn under", here, false, take, undefined],
  ["another, for a student of age", there, true, take, undefined],
] as const)("a teacher's signature under %s", (_, parentSignature, ofAge, takes, hint) => {
  const lost = { ...row, parentSignature, teacherSignatures: { [de]: drawn(3, here) } };

  const shown = card(
    ["teacherSignatures", "de"],
    lost,
    source({ ...row, parentSignature }, { ofAge }),
  );

  expect([shown.hint, shown.take]).toEqual([hint, takes]);
});

// The row holds a dash where the student gave no reason (`Absence.noReason`).
it("a deleted absence without a reason shows only who signed", () => {
  const { texts, signers } = card([], { ...parents, reason: Absence.noReason }, source(undefined));

  expect([texts, signers]).toEqual([[], "Unterschriften: Eltern"]);
});

const again = "Dann muss die Lehrkraft für Deutsch neu unterschreiben.";

// A teacher's under an older signature of the parents comes back, but its line stands open again.
it.each([
  ["nobody's", row, undefined, 0, undefined],
  [
    "the parents' and two teachers'",
    { ...parents, teacherSignatures: { [ma]: drawn(3, here), [de]: drawn(4, here) } },
    "Unterschriften: Eltern, Deutsch, Mathematik",
    3,
    undefined,
  ],
  [
    "one under the parents' older one",
    { ...parents, teacherSignatures: { [ma]: drawn(3, here), [de]: drawn(4, there) } },
    "Unterschriften: Eltern, Mathematik",
    3,
    again,
  ],
  [
    "the class teacher's",
    { ...parents, classTeacherSignature: drawn(3, here) },
    "Unterschriften: Eltern, Klassenlehrkraft",
    2,
    undefined,
  ],
] as const)(
  "a deleted absence with %s signatures names those that count",
  (_, lost, line, all, hint) => {
    const shown = card([], lost, source(undefined));

    // The PDF draws every one of them.
    expect([shown.signers, shown.signatures?.length, shown.hint]).toEqual([line, all, hint]);
  },
);

// Its lessons would count twice, which the form refuses too.
it.each([
  ["all", row.courses, "Für diese Stunden"],
  ["some", [row.courses[0]], "Für einige dieser Stunden"],
] as const)(
  "a deleted absence whose lessons another holds, %s of them, stays",
  (_, courses, of) => {
    const other = Absence.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff");

    const shown = card([], parents, {
      ...source(undefined),
      absences: [{ ...row, courses, id: other, waiting: false }],
    });

    expect([shown.take, shown.leave, shown.hint]).toEqual([
      undefined,
      "Gelöscht lassen",
      `${of} gibt es schon eine andere Fehlzeit. Willst du diese hier zurück, lösch zuerst die andere.`,
    ]);
  },
);

// Taking an entry that is back would write over what it holds since.
it.each([
  ["a deleted absence", [], undefined, "Gelöscht", "Wiederherstellen"],
  [
    "one deleted after its signature",
    ["parentSignature"],
    undefined,
    "Gelöscht",
    "Wiederherstellen",
  ],
  ["one that is back", [], row, "Geändert", undefined],
] as const)(
  "%s shows all it held, and comes back only while it is gone",
  (_, part, held, verb, takes) => {
    const shown = card(part, parents, source(held));

    expect([
      shown.about,
      shown.take,
      shown.texts,
      shown.signers,
      shown.signatures?.map(({ name }) => name),
    ]).toEqual([
      `${verb}: Fehlzeit Mo,\u00A07.12.`,
      takes,
      ["Krank"],
      "Unterschriften: Eltern",
      ["Unterschrift der Eltern vom 7. Dezember 2026"],
    ]);
  },
);

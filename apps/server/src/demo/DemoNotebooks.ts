/**
 * The demo notebooks' Kurswahlen and content, sealed as the persona's device would (D55, ADR 0027)
 * and checked by the engine's push as its commands. A new school week or term, or a seed that
 * writes otherwise than the one that wrote them, replaces them, testers' changes and all (M6.6).
 */
import { Demo } from "@stu/api/Demo";
import {
  Absence,
  CivilTime,
  CourseHistory,
  Enrollment,
  ExamSubjects,
  Grade,
  type GradeRules,
  Homework,
  type Notebook,
  NotebookProfile,
  SchoolYear,
  Studienbuch,
  type Term,
  Timetable,
} from "@stu/core";
import { CryptoSuite, SealedRow, SpaceKey } from "@stu/e2ee";
import { Bounds, CanonicalJson, Command, Protocol, Sync, Tx } from "@stu/sync";
import { Push, SyncServer, SyncWriter } from "@stu/sync/server";
import * as Arr from "effect/Array";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AccountLock } from "../account/AccountLock.ts";
import { Deletion } from "../account/Deletion.ts";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import type { Schools } from "../school/Schools.ts";
import { Sync as ServerSync } from "../sync/Sync.ts";
import { DemoAccounts } from "./DemoAccounts.ts";
import { DemoKeys } from "./DemoKeys.ts";
import { DemoSchool } from "./DemoSchool.ts";

export * as DemoNotebooks from "./DemoNotebooks.ts";

/**
 * A homework entry, due `due` school days after the seed's day, and done the school day before if
 * `done`.
 */
interface Entry {
  readonly course: string;
  readonly title: string;
  readonly description?: string;
  readonly due: number;
  readonly done?: true;
}

/** Invented entries in each persona's own courses. */
const homework: Readonly<Record<Demo.Persona, ReadonlyArray<Entry>>> = {
  lena: [
    { course: "ma-1", title: "Aufgaben S. 112, Nr. 3 bis 7", due: 1 },
    {
      course: "de-1",
      title: "Erörterung zu Ende schreiben",
      description: "Mindestens zwei Seiten, Gegenargumente nicht vergessen.",
      due: 2,
    },
    { course: "en-1", title: "Vocabulary Unit 4 lernen", due: 3 },
    { course: "bi-1", title: "Versuchsprotokoll abgeben", due: 5 },
    { course: "ge-1", title: "Quellenanalyse zur Weimarer Republik", due: 7 },
    { course: "ku-1", title: "Drei Perspektivstudien ins Skizzenbuch", due: -1, done: true },
  ],
  tom: [
    { course: "ma-1", title: "Übungsblatt Ableitungen", due: 1 },
    { course: "ch-1", title: "Reaktionsgleichungen, Arbeitsblatt 5", due: 2 },
    { course: "pw-1", title: "Zeitungsartikel zusammenfassen", due: 4 },
    {
      course: "en-1",
      title: "Short story: ein neues Ende schreiben",
      description: "Höchstens 300 Wörter.",
      due: 6,
    },
    { course: "mu-1", title: "Referat über Filmmusik vorbereiten", due: 8 },
    { course: "de-1", title: "Gedichtanalyse überarbeiten", due: -1, done: true },
  ],
  mia: [
    { course: "ma-1", title: "Abiturklausur 2024, Aufgabe 2", due: 1 },
    { course: "en-1", title: "Comment zu Brave New World", due: 3 },
    { course: "bi-1", title: "Lernzettel Neurobiologie", due: 5 },
    { course: "ge-1", title: "Referat Kalter Krieg", due: -1, done: true },
  ],
};

/** A grade from `ago` days before the seed's day, or the term's first day if that is later. */
interface Mark {
  readonly course: string;
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly ago: number;
  readonly note?: string;
}

/** Invented grades on the Oberstufe's points, a few per course, with a Gesamtnote in one. */
const grades: Readonly<Record<Demo.Persona, ReadonlyArray<Mark>>> = {
  lena: [
    { course: "ma-1", kind: "Written", value: 12, ago: 60, note: "Stochastik" },
    { course: "ma-1", kind: "Written", value: 9, ago: 30, note: "Funktionen" },
    { course: "ma-1", kind: "Oral", value: 10, ago: 20 },
    { course: "de-1", kind: "Written", value: 11, ago: 55, note: "Lyrik" },
    { course: "de-1", kind: "Oral", value: 12, ago: 25 },
    { course: "en-1", kind: "Written", value: 14, ago: 50, note: "Mediation" },
    { course: "en-1", kind: "Oral", value: 13, ago: 23 },
    { course: "en-1", kind: "Overall", value: 13, ago: 10 },
    { course: "bi-1", kind: "Written", value: 8, ago: 58, note: "Zellbiologie" },
    { course: "bi-1", kind: "Oral", value: 11, ago: 12 },
    { course: "ge-1", kind: "Written", value: 6, ago: 45, note: "Weimarer Republik" },
    { course: "ge-1", kind: "Oral", value: 9.5, ago: 21 },
    { course: "ku-1", kind: "Written", value: 13, ago: 35, note: "Linolschnitt" },
    { course: "ku-1", kind: "Oral", value: 14, ago: 15 },
  ],
  tom: [
    { course: "ma-1", kind: "Written", value: 7, ago: 40, note: "Ableitungen" },
    { course: "ma-1", kind: "Oral", value: 9, ago: 15 },
    { course: "de-1", kind: "Written", value: 10, ago: 50 },
    { course: "de-1", kind: "Oral", value: 11, ago: 20 },
    { course: "de-1", kind: "Overall", value: 10.5, ago: 8 },
    { course: "en-1", kind: "Written", value: 12, ago: 30 },
    { course: "ch-1", kind: "Oral", value: 8, ago: 18 },
    { course: "ph-1", kind: "Written", value: 7, ago: 33, note: "Mechanik" },
    { course: "ge-1", kind: "Written", value: 9, ago: 26 },
    { course: "pw-1", kind: "Oral", value: 10, ago: 16 },
    { course: "wn-1", kind: "Oral", value: 11, ago: 13 },
    { course: "mu-1", kind: "Oral", value: 12, ago: 22 },
    { course: "sp-1", kind: "Oral", value: 14, ago: 9 },
    { course: "sf-1", kind: "Written", value: 13, ago: 19, note: "Exposé" },
  ],
  mia: [
    { course: "ma-1", kind: "Written", value: 11, ago: 45, note: "Analysis" },
    { course: "ma-1", kind: "Oral", value: 12, ago: 15 },
    { course: "en-1", kind: "Written", value: 13, ago: 40 },
    { course: "en-1", kind: "Oral", value: 14, ago: 12 },
    { course: "bi-1", kind: "Written", value: 9, ago: 35, note: "Genetik" },
    { course: "bi-1", kind: "Oral", value: 10, ago: 14 },
    { course: "de-1", kind: "Overall", value: 10, ago: 9 },
    { course: "ge-1", kind: "Written", value: 7, ago: 30 },
    { course: "ge-1", kind: "Oral", value: 8, ago: 11 },
    { course: "ku-1", kind: "Written", value: 12, ago: 25 },
    { course: "sp-1", kind: "Oral", value: 13, ago: 10 },
    { course: "ph-1", kind: "Written", value: 8, ago: 32, note: "Optik" },
    { course: "pw-1", kind: "Oral", value: 10, ago: 17 },
    { course: "wn-1", kind: "Written", value: 11, ago: 24 },
    { course: "sf-1", kind: "Oral", value: 12, ago: 13 },
  ],
};

/**
 * Invented Zeugnisnoten of the Qualifikationsphase's Halbjahre that ended before the seed's day, by
 * Jahrgang and Halbjahr and then course: Mia's Jahrgang 12, so Block I counts three Halbjahre in
 * 13/1, and from February her 13/1 and Tom's 12/1. Each comes with a Klausur a point below and an
 * oral grade a point above.
 */
const reports: Partial<
  Record<Demo.Persona, Readonly<Record<string, Readonly<Record<string, number>>>>>
> = {
  mia: {
    "12/1": {
      "ma-1": 10,
      "de-1": 9,
      "en-1": 12,
      "bi-1": 8,
      "ge-1": 7,
      "ku-1": 12,
      "sp-1": 13,
      "ph-1": 7,
      "pw-1": 9,
      "wn-1": 11,
      "sf-1": 12,
    },
    "12/2": {
      "ma-1": 11,
      "de-1": 10,
      "en-1": 13,
      "bi-1": 9,
      "ge-1": 8,
      "ku-1": 13,
      "sp-1": 14,
      "ph-1": 8,
      "pw-1": 10,
      "wn-1": 12,
      "sf-1": 11,
    },
    "13/1": {
      "ma-1": 11,
      "de-1": 10,
      "en-1": 14,
      "bi-1": 10,
      "ge-1": 8,
      "ku-1": 12,
      "sp-1": 13,
      "ph-1": 8,
      "pw-1": 10,
      "wn-1": 11,
      "sf-1": 12,
    },
  },
  tom: {
    "12/1": {
      "ma-1": 8,
      "de-1": 10,
      "en-1": 12,
      "ch-1": 9,
      "pw-1": 10,
      "mu-1": 11,
      "sp-1": 14,
      "ph-1": 8,
      "ge-1": 9,
      "wn-1": 11,
      "sf-1": 12,
    },
  },
};

/**
 * An absence in a past school week of the demo timetable, from `weekday` (1 for Monday) for
 * `length` days, with the day of each lesson it missed as an offset from its first day.
 */
interface Missed {
  readonly weeksAgo: number;
  readonly weekday: number;
  readonly length?: number;
  readonly reason: string;
  /**
   * Who signed: a parent two days after it, and the day after that each course's teacher, or only the
   * first course's.
   */
  readonly signed?: "all" | "first";
  /** The Klausuren it missed, none sorted out yet. */
  readonly exams?: Arr.NonEmptyReadonlyArray<{ readonly courseId: string; readonly on: number }>;
  /** The days on which the persona was at another lesson. */
  readonly inPart?: Arr.NonEmptyReadonlyArray<number>;
  /** Sorted by course, as `absence.record` keeps them. */
  readonly courses: Arr.NonEmptyReadonlyArray<{
    readonly courseId: string;
    readonly on: Arr.NonEmptyReadonlyArray<number>;
  }>;
}

/** Invented scrawls, which spell nobody's name. */
const scrawls = {
  parent:
    "M250 60l23 1 5 5 -15 17 -61 55 -18 29 -4 18 2 17 13 20 19 14 22 9 -5 0M130 150l48 -28 25 -10 36 -7 24 1 24 6 25 10 48 28M300 240l-3 -1 -3 -9 11 -36 21 -26 16 -10 8 -1 14 3 10 12 6 17 1 17 -5 21 -14 12 -11 -5 2 -8 7 -5 19 -7 32 -6 19 1 7 5 1 7 -11 14 -7 2 -6 -4 4 -25 18 -27 16 -14 17 -8 21 4 9 12 2 8 1 17 -3 16 -10 16 -8 4 -8 -4 -2 -6 3 -6 8 -5 17 -3 47 6 9 6 -6 8 -16 0 0 -12 6 -12 27 -25 26 -10 20 5 9 17 -1 14 -8 17 -8 6 -7 0 -5 -7 4 -12 8 -6 12 -3 21 1 25 9 12 10 -5 6 -16 0 -3 -4 2 -6 28 -19 33 -9 18 4 7 12 -4 14 -14 8M720 226l34 -30 21 -4 27 14 48 46",
  teachers: [
    "M315 106l-14 -16 -16 -12 -19 -8 -20 -2 -19 3 -18 8 -22 20 -11 18 -6 19 0 41 6 19 10 17 21 18 17 8 26 2 24 -8 26 -24 8 -16 5 -36 -10 -34 -16 -19 -28 -14M330 225l-6 -8 9 -31 17 -28 22 -19 20 -4 12 6 16 26 4 15 0 24 -6 11 -13 6 -11 -3 -1 -10 24 -32 36 -32 36 -17 18 5 5 12 -1 17 -17 43 -14 13 -10 1 -4 -9 6 -16 17 -8 25 1 50 10 3 4 -1 5 -11 10 -14 1 -2 -7 1 -11 12 -23 28 -32 16 -10 16 -5 13 3 11 9 8 20 1 16 -2 14 -7 16 -14 9 -14 -3 1 -8 16 -12 39 -19 26 -8 19 0 7 5 1 14 -11 20 -16 9M250 275l109 -14 137 -8 165 8 109 14",
    "M210 70l16 21 4 13 -1 7 -7 14 -28 35 -4 13 7 21 28 35 5 13 0 7 -12 21M260 235l-3 -1 -3 -11 10 -27 15 -17 17 -9 17 3 15 20 1 18 -4 14 -12 9 -7 -3 0 -10 8 -6 13 -3 16 0 23 5 9 5 2 5 -4 4 -8 2 -8 -4 1 -8 8 -10 24 -14 19 -5 15 3 8 8 -2 18 -12 11 -7 -3 -1 -5 6 -20 21 -17 17 -3 15 5 13 17 -1 17 -6 6 -8 1 -6 -3 0 -4 18 -7 46 3 8 5 -3 4 -14 1 -4 -4 1 -4 20 -16 27 -7 15 1 12 11 1 5 -4 8 -12 5 -6 -7 3 -10 10 -8 15 -5 24 2 17 11 3 11 -9 5 -8 0 -5 -4 23 -5 39 1 11 3 -1 3 -14 1 -5 -5 10 -8 31 -7 28 4 5 6 -2 5 -11 4M180 95l33 13 33 5 33 -5 78 -29 33 -1",
  ],
} as const;

/**
 * Invented absences on the persona's lessons of the demo timetable's weekdays, dropped when they
 * fall before the term.
 */
const absences: Readonly<Record<Demo.Persona, ReadonlyArray<Missed>>> = {
  lena: [
    {
      weeksAgo: 1,
      weekday: 2,
      reason: "Arzttermin",
      courses: [
        { courseId: "de-1", on: [0] },
        { courseId: "en-1", on: [0] },
        { courseId: "ge-1", on: [0] },
        { courseId: "sp-1", on: [0] },
      ],
    },
    {
      weeksAgo: 2,
      weekday: 4,
      length: 2,
      reason: "krank",
      signed: "all",
      exams: [{ courseId: "ma-1", on: 1 }],
      inPart: [1],
      courses: [
        { courseId: "bi-1", on: [0] },
        { courseId: "ge-1", on: [0] },
        { courseId: "ku-1", on: [1] },
        { courseId: "ma-1", on: [1] },
      ],
    },
    {
      weeksAgo: 3,
      weekday: 1,
      reason: "krank",
      signed: "first",
      inPart: [0],
      courses: [
        { courseId: "bi-1", on: [0] },
        { courseId: "de-1", on: [0] },
        { courseId: "ma-1", on: [0] },
      ],
    },
  ],
  tom: [
    {
      weeksAgo: 1,
      weekday: 3,
      reason: "Arzttermin",
      inPart: [0],
      courses: [
        { courseId: "de-1", on: [0] },
        { courseId: "ma-1", on: [0] },
      ],
    },
  ],
  mia: [],
};

/**
 * The Prüfungsfächer, by subject id, of the personas in the Qualifikationsphase. P1 and P2 make
 * the mathematisch-naturwissenschaftliche Schwerpunkt (VO-GO § 10 Abs. 2), whose second science
 * is Physik.
 */
const examSubjects: Partial<
  Record<Demo.Persona, Schema.Struct.Encoded<(typeof ExamSubjects.Row)["fields"]>>
> = {
  tom: { p1: "ma", p2: "ch", p3: "en", p4: "pw", p5: "de" },
  mia: { p1: "ma", p2: "bi", p3: "en", p4: "ge", p5: "de" },
};

/**
 * A fixed id in the form of a random UUID, as `Homework.Id` requires, so every seed names an entry
 * alike: the first 16 bytes of a SHA-256 over the notebook and the entry's place.
 */
const entryId = Effect.fn("DemoNotebooks.entryId")(function* (
  notebook: Notebook.Id,
  index: number | string,
) {
  const crypto = yield* Crypto.Crypto;
  const name = new TextEncoder().encode(`${notebook}\u0000${index}`);
  const bytes = (yield* crypto.digest("SHA-256", name)).slice(0, 16);

  // RFC 9562: version 4 in the high nibble of byte 6, variant 0b10 in the high bits of byte 8.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Hex.encode(bytes);

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}, Effect.orDie);

const encodeDate = Schema.encodeEffect(CivilTime.PlainDate);

/** A row's JSON as a device's `Tx` stores it, from the row's encoded fields. */
const json = <T extends Sync.Any>(table: T, encoded: Schema.Struct.Encoded<T["fields"]>) =>
  Effect.flatMap(Schema.decodeUnknownEffect(table.codec)(encoded), (row) =>
    // A table's codec decodes to its row by construction, which TypeScript can't see through `T`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    Tx.canonical(table, row as Sync.Row<T>),
  );

type GradeFields = Schema.Struct.Encoded<(typeof Grade.Row)["fields"]>;

/** A grade row's fields as JSON, built one optional field at a time. */
type GradeJson = { -readonly [Field in keyof GradeFields]: GradeFields[Field] };

type AbsenceFields = Schema.Struct.Encoded<(typeof Absence.Row)["fields"]>;

/** An absence row's fields as JSON, built one optional field at a time. */
type AbsenceJson = { -readonly [Field in keyof AbsenceFields]: AbsenceFields[Field] };

type HomeworkFields = Schema.Struct.Encoded<(typeof Homework.Row)["fields"]>;

/** A homework row's fields as JSON, built one optional field at a time. */
type HomeworkJson = { -readonly [Field in keyof HomeworkFields]: HomeworkFields[Field] };

/** A grade row of the notebook, with an id from its place in the seed. */
const gradeRow = Effect.fn("DemoNotebooks.gradeRow")(function* (
  notebook: Notebook.Id,
  place: string,
  fields: GradeJson,
) {
  return {
    table: Grade.Row.name,
    id: yield* entryId(notebook, `grade-${place}`),
    json: yield* json(Grade.Row, fields),
  };
});

/**
 * The persona's {@link reports} in the `past` terms it chose courses for: per course a Klausur in
 * the term's seventh week, an oral grade in its eleventh and the Zeugnisnote three weeks before
 * its end, each on a weekday.
 */
const pastGrades = Effect.fn("DemoNotebooks.pastGrades")(function* (
  persona: Demo.Persona,
  past: ReadonlyArray<DemoSchool.PastTerm>,
  choices: ReadonlyArray<Schools.Choice>,
) {
  const { notebook } = DemoSchool.personas[persona];

  const weekday = (date: CivilTime.PlainDate, day: number) =>
    encodeDate(CivilTime.addDays(Timetable.schoolWeek(date), day));

  const graded = past.flatMap((term) => {
    const chosen = choices.find((each) => each.termId === term.id);
    const halbjahr = `${String(chosen?.gradeLevel)}/${String(term.half.number)}`;

    return Object.entries(reports[persona]?.[halbjahr] ?? {}).map(([courseId, value]) => ({
      term,
      courseId,
      value,
    }));
  });

  return yield* Effect.forEach(
    graded,
    ({ term, courseId, value }) =>
      Effect.gen(function* () {
        const { start, end } = term.half.dates;
        const of = { courseId, termId: term.id, scale: "Points" } as const;
        const place = `${term.id}-${courseId}`;

        return [
          yield* gradeRow(notebook, `${place}-written`, {
            ...of,
            kind: "Written",
            value: value - 1,
            date: yield* weekday(CivilTime.addDays(start, 42), 1),
          }),
          yield* gradeRow(notebook, `${place}-oral`, {
            ...of,
            kind: "Oral",
            value: value + 1,
            date: yield* weekday(CivilTime.addDays(start, 70), 3),
          }),
          yield* gradeRow(notebook, `${place}-overall`, {
            ...of,
            kind: "Overall",
            value,
            date: yield* weekday(CivilTime.addDays(end, -21), 4),
            endOfTerm: true,
          }),
        ];
      }),
    { concurrency: 1 },
  ).pipe(Effect.map(Arr.flatten));
});

/** A notebook row as a device's run writes it, before the push seals it. */
interface Row {
  readonly table: string;
  readonly id: string;
  readonly json: string;
}

/**
 * One absence in the persona's Jahrgang 10 last school year, in every course they had then, where
 * the class teacher signs (`DemoSchool`'s limit). Only a parent has, so testers can go on.
 */
const absenceInTenth = Effect.fn("DemoNotebooks.absenceInTenth")(function* (
  notebook: Notebook.Id,
  past: ReadonlyArray<DemoSchool.PastTerm>,
  choices: ReadonlyArray<Schools.Choice>,
) {
  const choice = choices.findLast(({ gradeLevel }) => gradeLevel === 10);
  const term = past.find((each) => each.id === choice?.termId);
  const [first, ...more] = choice?.courseIds ?? [];

  if (term === undefined || first === undefined) return [];

  const day = CivilTime.addDays(Timetable.schoolWeek(term.half.dates.start), 72);
  const on = yield* encodeDate(day);
  const missedOn = (courseId: string) => ({ courseId, lessons: [on] as const });

  const parentSignature = {
    id: yield* entryId(notebook, "absence-tenth-parent"),
    strokes: scrawls.parent,
    signedOn: yield* encodeDate(CivilTime.addDays(day, 1)),
  };

  return [
    {
      table: Absence.Row.name,
      id: yield* entryId(notebook, "absence-tenth"),
      json: yield* json(Absence.Row, {
        termId: term.id,
        days: { start: on, end: on },
        reason: "krank",
        courses: [missedOn(first), ...more.map(missedOn)],
        parentSignature,
      }),
    },
  ];
});

/**
 * The persona's profile, Prüfungsfächer, homework, grades and absences in `term`, its grades in
 * `past` terms, and the copy of its Kurswahlen, as rows a device's run would write.
 */
const rows = Effect.fn("DemoNotebooks.rows")(function* (
  persona: Demo.Persona,
  today: CivilTime.PlainDate,
  term: Term.Id,
  past: ReadonlyArray<DemoSchool.PastTerm>,
  choices: ReadonlyArray<Schools.Choice>,
) {
  const { notebook } = DemoSchool.personas[persona];

  const day = (schoolDays: number) => encodeDate(DemoSchool.schoolDay(today, schoolDays));

  const profile = {
    table: NotebookProfile.Row.name,
    id: notebook,
    json: yield* json(NotebookProfile.Row, { displayName: Demo.names[persona] }),
  };

  const marked = examSubjects[persona];

  const exams =
    marked === undefined
      ? []
      : [
          {
            table: ExamSubjects.Row.name,
            id: Sync.idIn(ExamSubjects.Row, notebook),
            json: yield* json(ExamSubjects.Row, marked),
          },
        ];

  const entries = yield* Effect.forEach(
    homework[persona],
    (entry, index) =>
      Effect.gen(function* () {
        const fields: HomeworkJson = {
          courseId: entry.course,
          title: entry.title,
          dueOn: yield* day(entry.due),
        };

        if (entry.description !== undefined) fields.description = entry.description;

        if (entry.done === true) fields.doneOn = yield* day(entry.due - 1);

        return {
          table: Homework.Row.name,
          id: yield* entryId(notebook, index),
          json: yield* json(Homework.Row, fields),
        };
      }),
    { concurrency: 1 },
  );

  const { start } = SchoolYear.around(today).current.dates;

  const marks = yield* Effect.forEach(
    grades[persona],
    (mark, index) =>
      Effect.gen(function* () {
        const date = CivilTime.addDays(today, -mark.ago);

        const fields: GradeJson = {
          courseId: mark.course,
          termId: term,
          kind: mark.kind,
          value: mark.value,
          date: yield* encodeDate(CivilTime.order(date, start) < 0 ? start : date),
          // The personas are in the Oberstufe this term (`DemoSchool.gradeLevel`).
          scale: "Points",
        };

        if (mark.note !== undefined) fields.note = mark.note;

        return yield* gradeRow(notebook, String(index), fields);
      }),
    { concurrency: 1 },
  );

  const monday = Timetable.schoolWeek(today);

  const missed = yield* Effect.forEach(
    absences[persona].flatMap((absence, index) => {
      const first = CivilTime.addDays(monday, absence.weekday - 1 - 7 * absence.weeksAgo);

      return CivilTime.order(first, start) < 0 ? [] : [{ absence, index, first }];
    }),
    ({ absence, index, first }) =>
      Effect.gen(function* () {
        const last = CivilTime.addDays(first, (absence.length ?? 1) - 1);
        const place = `absence-${String(index)}`;

        const fields: AbsenceJson = {
          termId: term,
          days: { start: yield* encodeDate(first), end: yield* encodeDate(last) },
          reason: absence.reason,
          courses: Arr.map(absence.courses, ({ courseId, on }) => ({
            courseId,
            lessons: Arr.map(on, (offset) => CivilTime.format(CivilTime.addDays(first, offset))),
          })),
        };

        if (absence.exams !== undefined) {
          fields.exams = yield* Effect.forEach(
            absence.exams,
            ({ courseId, on }) =>
              Effect.map(encodeDate(CivilTime.addDays(first, on)), (date) => ({
                courseId,
                date,
                kind: "Klausur",
                settled: false,
              })),
            { concurrency: 1 },
          );
        }

        if (absence.inPart !== undefined) {
          fields.partDays = Arr.map(absence.inPart, (on) =>
            CivilTime.format(CivilTime.addDays(first, on)),
          );
        }

        if (absence.signed !== undefined) {
          const parent = yield* entryId(notebook, `${place}-parent`);

          fields.parentSignature = {
            id: parent,
            strokes: scrawls.parent,
            signedOn: yield* encodeDate(CivilTime.addDays(last, 2)),
          };

          const signedOn = yield* encodeDate(CivilTime.addDays(last, 3));

          const teachers = yield* Effect.forEach(
            absence.signed === "all" ? absence.courses : [absence.courses[0]],
            ({ courseId }, at) =>
              Effect.map(
                entryId(notebook, `${place}-${courseId}`),
                (id) =>
                  [
                    courseId,
                    {
                      id,
                      strokes: scrawls.teachers[at % 2 === 0 ? 0 : 1],
                      signedOn,
                      follows: parent,
                    },
                  ] as const,
              ),
            { concurrency: 1 },
          );

          fields.teacherSignatures = Object.fromEntries(teachers);
        }

        return {
          table: Absence.Row.name,
          id: yield* entryId(notebook, place),
          json: yield* json(Absence.Row, fields),
        };
      }),
    { concurrency: 1 },
  );

  const lastYear = yield* absenceInTenth(notebook, past, choices);

  const history = {
    table: CourseHistory.Row.name,
    id: Sync.idIn(CourseHistory.Row, notebook),
    json: yield* json(CourseHistory.Row, {
      enrollments: choices.toSorted((a, b) => a.termId.localeCompare(b.termId)),
    }),
  };

  const earlier = yield* pastGrades(persona, past, choices);

  return [profile, ...exams, ...entries, ...marks, ...earlier, ...missed, ...lastYear, history];
}, Effect.orDie);

/**
 * What the seed writes for the persona on `day`: its Kurswahlen in the term that holds the day and
 * in the terms before it since last school year, which stay readable, and its notebook's rows.
 */
export interface Content {
  readonly term: Term.Id;
  readonly choices: ReadonlyArray<Schools.Choice>;
  readonly rows: ReadonlyArray<Row>;
}

export const content = Effect.fn("DemoNotebooks.content")(function* (
  persona: Demo.Persona,
  day: CivilTime.PlainDate,
) {
  const { term, past } = yield* DemoSchool.data(day);
  const of = DemoSchool.personas[persona];

  // Their terms ended, which a device's `enrollment.set` refuses, so the seed writes them itself.
  const choices = [
    ...past.map((each) => DemoSchool.pastChoice(of, each)),
    DemoSchool.choice(of, term),
  ];

  return { term, choices, rows: yield* rows(persona, day, term, past, choices) } satisfies Content;
});

/** The SHA-256 of the content as canonical JSON, in hex. */
export const fingerprint = Effect.fn("DemoNotebooks.fingerprint")(function* (content: Content) {
  const crypto = yield* Crypto.Crypto;
  const json = yield* Effect.fromResult(CanonicalJson.encode(content));

  return Hex.encode(yield* crypto.digest("SHA-256", new TextEncoder().encode(json)));
}, Effect.orDie);

/** The seed's own client, which sends a notebook's content once, in as few commands as it can. */
const clientOf = (persona: Demo.Persona) => `demo-seed-${persona}`;

/** The server keeps a sealed row's table inside its ciphertext, and an empty one beside it. */
const sealedTable = "";

const decodeBox = Schema.decodeUnknownEffect(Schema.toCodecJson(SpaceKey.KeyBox));

/**
 * The key of the notebook's current epoch and the boxes a command sends with it: the persona's own
 * box opened as its device would, or a new key for epoch 0 in a box to the persona. A demo
 * account's root key never changes, so its box at any epoch opens with generation 0.
 */
const keyOf = Effect.fn("DemoNotebooks.keyOf")(function* (
  persona: Demo.Persona,
  epoch: number | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const { account, notebook } = DemoSchool.personas[persona];
  const { keys, record } = yield* DemoKeys.chain(account);

  if (epoch === null) {
    const key = yield* SpaceKey.generate;
    const box = yield* SpaceKey.box(notebook, [{ epoch: 0, key }], record, keys);

    return { epoch: 0, key, boxes: [box] };
  }

  const [stored] = yield* sql<{ readonly data: unknown }>`
    select data from sync_row
    where space_id = ${notebook} and tbl = ${Protocol.keyBoxTable}
      and id = ${`${String(epoch)}:${account}`} and data is not null
  `;

  const [current] = yield* SpaceKey.openBox(yield* decodeBox(stored?.data), notebook, keys, record);

  if (current === undefined) return yield* Effect.die(`No key opens ${notebook}'s epoch ${epoch}`);

  return { epoch, key: current.key, boxes: [] };
}, Effect.orDie);

/**
 * Makes the persona's sealed rows `wanted` and no others, as the persona's device would: each row
 * sealed over the version it replaces, and a tombstone for every other live row, testers' own
 * among them. A notebook without a key epoch gets epoch 0 with the first command. The caller's
 * transaction holds the account and the notebook, so no device's command lands in between.
 */
const seal = Effect.fn("DemoNotebooks.seal")(function* (
  persona: Demo.Persona,
  wanted: ReadonlyArray<Row>,
) {
  const sql = yield* SqlClient.SqlClient;
  const push = yield* Push.Service;
  const { account, notebook } = DemoSchool.personas[persona];

  // The account, then the notebook, in the order a device's command locks them.
  yield* AccountLock.hold(account, "share");

  const [space] = yield* sql<{ readonly epoch: number | null }>`
    select key_epoch as epoch from space where id = ${notebook} for no key update
  `;

  if (space === undefined) return yield* Effect.die(`The notebook ${notebook} doesn't exist`);
  const { epoch, key, boxes } = yield* keyOf(persona, space.epoch);

  const stored = yield* sql<{ readonly id: string; readonly version: number }>`
    select id, version::float8 as version from sync_row
    where space_id = ${notebook} and tbl = ${sealedTable} and ct is not null
  `;

  const live = new Map(stored.map((row) => [row.id, row.version]));

  const over = (id: string) => {
    const version = live.get(id);

    return version === undefined ? Command.Absent.make({}) : Command.AtVersion.make({ version });
  };

  const puts = yield* Effect.forEach(
    wanted,
    (row) =>
      Effect.map(SealedRow.seal({ space: notebook, ...row }, account, epoch, key), (sealed) => ({
        space: notebook,
        id: row.id,
        base: over(row.id),
        ...sealed,
      })),
    { concurrency: 1 },
  );

  const kept = new Set(wanted.map((row) => row.id));

  const envelope = SealedRow.Envelope.make({
    format: SealedRow.format,
    suite: CryptoSuite.id,
    keyEpoch: epoch,
    author: account,
  });

  const tombstones = stored
    .filter((row) => !kept.has(row.id))
    .map((row) => ({ space: notebook, id: row.id, base: over(row.id), envelope, ct: null }));

  const [client] = yield* sql<{ readonly last: number }>`
    select last_mutation_id::float8 as last from sync_client where id = ${clientOf(persona)}
  `;

  const last = client?.last ?? 0;
  const at = yield* DateTime.now;

  // The first command opens the epoch if it's new, the rest write into it, as many rows as one may
  // take.
  const commands = Arr.chunksOf([...puts, ...tombstones], Bounds.maxSealedWrites).map(
    (chunk, index) =>
      Command.Seal.make({
        mutationId: last + 1 + index,
        at,
        writes: chunk,
        boxes: index === 0 ? boxes : [],
        links: [],
      }),
  );

  const { outcomes } = yield* push.push(account, {
    clientId: clientOf(persona),
    syncEpoch: null,
    contract: Studienbuch.schema.contract,
    commands,
  });

  const declined = outcomes.find((outcome) => outcome._tag !== "Applied");

  if (declined !== undefined || outcomes.length !== commands.length) {
    return yield* Effect.die(
      `The server didn't apply ${notebook}'s demo content: ${declined?._tag ?? "no outcome"}`,
    );
  }
});

/**
 * Makes the persona's Kurswahlen `choices` and no others, with `enrollment.set`'s rules in one
 * write, so its course memberships change once.
 */
const enroll = Effect.fn("DemoNotebooks.enroll")(function* (
  persona: Demo.Persona,
  choices: ReadonlyArray<Schools.Choice>,
) {
  const writer = yield* SyncWriter.Service;
  const { notebook } = DemoSchool.personas[persona];

  yield* writer.write(
    notebook,
    Enrollment.set.writes,
    Effect.gen(function* () {
      const tx = yield* Tx.Service;
      const terms = new Set<string>(choices.map((choice) => choice.termId));

      for (const { id } of yield* tx.list(Enrollment.Row, notebook)) {
        if (!terms.has(id)) yield* tx.remove(Enrollment.Row, notebook, id);
      }

      // Past terms have ended, which only the server's own history may choose for.
      for (const choice of choices) {
        yield* Enrollment.choose({ notebook, ...choice }, Enrollment.any);
      }
    }),
  );
});

/**
 * Whether the persona still holds what the seed wrote: written in the school week and term of
 * `now`'s day, by a seed that writes the same content for that day as this one. A term can begin
 * within a week. Testers' changes don't count.
 */
const current = Effect.fn("DemoNotebooks.current")(function* (
  persona: Demo.Persona,
  today: CivilTime.PlainDate,
  now: Content,
) {
  const seeded = yield* DemoAccounts.seeded(persona);

  if (Option.isNone(seeded)) return false;
  const { sha256, on } = seeded.value;

  if (CivilTime.order(Timetable.schoolWeek(on), Timetable.schoolWeek(today)) !== 0) return false;
  const then = yield* content(persona, on);

  return then.term === now.term && (yield* fingerprint(then)) === sha256;
});

/**
 * Brings the persona's notebook to the seed (M6.6). Unless it is {@link current}, its Kurswahlen
 * and content become what the seed writes `today`, in one transaction, and testers' changes go.
 * Its sessions stay, and its devices pull the new rows and tombstones. Answers whether it wrote.
 */
export const follow = Effect.fn("DemoNotebooks.follow")(function* (
  persona: Demo.Persona,
  today: CivilTime.PlainDate,
) {
  const sql = yield* SqlClient.SqlClient;

  const now = yield* content(persona, today);

  if (yield* current(persona, today, now)) return false;
  const sha256 = yield* fingerprint(now);

  // A command the server refuses takes everything back, so the next seed tries again whole.
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* seal(persona, now.rows);
      yield* enroll(persona, now.choices);
      yield* DemoAccounts.markSeeded(persona, sha256, today);
    }),
  );

  return true;
});

/**
 * The engine's push with the seed's writers, checking boxes against the key store like the
 * server's. The seed is the push's only client and as new as the server, so its own contract is
 * the minimum.
 */
export const layer = Push.layer(Studienbuch.schema.contract).pipe(
  Layer.provideMerge(SyncServer.writers(Studienbuch.schema)),
  Layer.provide(Layer.mergeAll(ServerSync.accountKeys, Deletion.accounts, S3Bucket.layer)),
);

/**
 * The demo notebooks' profile, Prüfungsfächer, homework, grades, absences and copy of their
 * Kurswahl, sealed as the persona's first device would (D55, ADR 0027) and sent as one `Seal`
 * through the engine's own push, so the server stores them after every check a device's command
 * passes. Only a notebook without a key epoch gets them.
 */
import { Demo } from "@stu/api/Demo";
import {
  Absence,
  CivilTime,
  CourseHistory,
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
import { SealedRow, SpaceKey } from "@stu/e2ee";
import { Bounds, Command, Sync, Tx } from "@stu/sync";
import { Push, SyncServer } from "@stu/sync/server";
import * as Arr from "effect/Array";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Deletion } from "../account/Deletion.ts";
import type { Schools } from "../school/Schools.ts";
import { Sync as ServerSync } from "../sync/Sync.ts";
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
  /** Sorted by course, as `absence.record` keeps them. */
  readonly courses: Arr.NonEmptyReadonlyArray<{
    readonly courseId: string;
    readonly on: Arr.NonEmptyReadonlyArray<number>;
  }>;
}

/**
 * Invented absences on the persona's lessons of the demo timetable's weekdays, dropped when they
 * fall before the term.
 */
const absences: Readonly<Record<Demo.Persona, ReadonlyArray<Missed>>> = {
  lena: [
    {
      weeksAgo: 1,
      weekday: 2,
      reason: "Erkältung",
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
      reason: "Magen-Darm",
      courses: [
        { courseId: "bi-1", on: [0] },
        { courseId: "ge-1", on: [0] },
        { courseId: "ku-1", on: [1] },
        { courseId: "ma-1", on: [1] },
      ],
    },
  ],
  tom: [
    {
      weeksAgo: 1,
      weekday: 3,
      reason: "Arzttermin",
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
        const fields: AbsenceFields = {
          termId: term,
          days: {
            start: yield* encodeDate(first),
            end: yield* encodeDate(CivilTime.addDays(first, (absence.length ?? 1) - 1)),
          },
          reason: absence.reason,
          courses: Arr.map(absence.courses, ({ courseId, on }) => ({
            courseId,
            lessons: Arr.map(on, (offset) => CivilTime.format(CivilTime.addDays(first, offset))),
          })),
        };

        return {
          table: Absence.Row.name,
          id: yield* entryId(notebook, `absence-${String(index)}`),
          json: yield* json(Absence.Row, fields),
        };
      }),
    { concurrency: 1 },
  );

  const history = {
    table: CourseHistory.Row.name,
    id: Sync.idIn(CourseHistory.Row, notebook),
    json: yield* json(CourseHistory.Row, {
      enrollments: choices.toSorted((a, b) => a.termId.localeCompare(b.termId)),
    }),
  };

  const earlier = yield* pastGrades(persona, past, choices);

  return [profile, ...exams, ...entries, ...marks, ...earlier, ...missed, history];
}, Effect.orDie);

/** The seed's own client, which sends a notebook's content once, in as few commands as it can. */
const clientOf = (persona: Demo.Persona) => `demo-seed-${persona}`;

/**
 * Opens the persona's notebook at key epoch 0 and seals its content into it, with grades in the
 * `past` terms and `choices` as its Kurswahlen' copy, unless the notebook has an epoch already:
 * from an earlier seed, or from a device that wrote first.
 */
export const seal = Effect.fn("DemoNotebooks.seal")(function* (
  persona: Demo.Persona,
  today: CivilTime.PlainDate,
  term: Term.Id,
  past: ReadonlyArray<DemoSchool.PastTerm>,
  choices: ReadonlyArray<Schools.Choice>,
) {
  const sql = yield* SqlClient.SqlClient;
  const push = yield* Push.Service;
  const { account, notebook } = DemoSchool.personas[persona];

  const [space] = yield* sql<{ readonly epoch: number | null }>`
    select key_epoch as epoch from space where id = ${notebook}
  `;

  if (space === undefined) return yield* Effect.die(`The notebook ${notebook} doesn't exist`);

  if (space.epoch !== null) return;

  const { keys, record } = yield* DemoKeys.chain(account);
  const key = yield* SpaceKey.generate;
  const box = yield* SpaceKey.box(notebook, [{ epoch: 0, key }], record, keys);

  const writes = yield* Effect.forEach(
    yield* rows(persona, today, term, past, choices),
    (row) =>
      Effect.map(SealedRow.seal({ space: notebook, ...row }, account, 0, key), (sealed) => ({
        space: notebook,
        id: row.id,
        base: Command.Absent.make({}),
        ...sealed,
      })),
    { concurrency: 1 },
  );

  const [client] = yield* sql<{ readonly last: number }>`
    select last_mutation_id::float8 as last from sync_client where id = ${clientOf(persona)}
  `;

  const last = client?.last ?? 0;
  const at = yield* DateTime.now;

  // The first command opens the epoch, the rest write into it, as many rows as one may take.
  const commands = Arr.chunksOf(writes, Bounds.maxSealedWrites).map((chunk, index) =>
    Command.Seal.make({
      mutationId: last + 1 + index,
      at,
      writes: chunk,
      boxes: index === 0 ? [box] : [],
      links: [],
    }),
  );

  // In one transaction, so a command the server refuses takes the epoch back with it, and the
  // next seed seals the notebook again instead of finding it opened and skipping it.
  yield* sql.withTransaction(
    Effect.gen(function* () {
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
    }),
  );
});

/**
 * The engine's push with the seed's writers, checking boxes against the key store like the
 * server's. The seed is the push's only client and as new as the server, so its own contract is
 * the minimum.
 */
export const layer = Push.layer(Studienbuch.schema.contract).pipe(
  Layer.provideMerge(SyncServer.writers(Studienbuch.schema)),
  Layer.provide(Layer.merge(ServerSync.accountKeys, Deletion.accounts)),
);

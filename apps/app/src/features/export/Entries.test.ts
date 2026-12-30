import { assert, it } from "@effect/vitest";
import {
  Absence,
  CivilTime,
  Course,
  Grade,
  Homework,
  Notebook,
  School,
  SchoolYear,
  Signature,
  Teacher,
  Term,
} from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Pdf } from "../../infra/pdf/Pdf.ts";
import { PhotoFiles } from "../../infra/photos/PhotoFiles.ts";
import { AbsenceRefused } from "../absences/AbsenceRefused.ts";
import type { Gradebook } from "../grades/Gradebook.ts";
import { GradeRefused } from "../grades/GradeRefused.ts";
import { Refused } from "../homework/Refused.ts";
import { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { Entries } from "./Entries.ts";

const date = Schema.decodeSync(CivilTime.PlainDate);

const term = (id: string, start: string, end: string, name: string, year: string) => ({
  id: Term.Id.make(id),
  row: {
    schoolYearId: SchoolYear.Id.make(year),
    name,
    dates: { start: date(start), end: date(end) },
  },
});

const earlier = term("2025-2", "2026-02-01", "2026-07-31", "2. Halbjahr 2025/26", "2025");
const winter = term("2026-1", "2026-08-01", "2027-01-31", "1. Halbjahr 2026/27", "2026");

const subject = (id: string, name: string, shortName: string): Gradebook.Course => ({
  id,
  subjectId: shortName.toLowerCase(),
  kind: Option.none(),
  ...SubjectMark.named(id, Option.some({ name, shortName })),
  short: name,
});

const grade = (id: string, courseId: string, termId: string, value: number, on: string) => ({
  id,
  courseId,
  termId,
  kind: "Written" as const,
  value,
  date: date(on),
  note: undefined,
  endOfTerm: false,
  enteredAt: undefined,
  scale: undefined,
  waiting: false,
});

const taught = (on: string, name: string) => ({ on: date(on), name });

/** No photo on the device, and none asked for. */
const none = { found: new Map<string, Pdf.Image>(), asked: false };

const typed = "Lies „Kapitel 3“ – Lena’s Notizen, 5 €, ğ ş ł 😀";

const parentSignature = Signature.Id.make("5c0d9f3e-1b2a-4c4d-8e5f-60718293a4b1");

/** Lena in Jahrgang 12: this Halbjahr's Kurswahl, and the one before entered afterwards. */
const source: Entries.Source = {
  facts: {
    name: Option.some("Lena Beispiel"),
    school: Option.some("Demo-Gesamtschule"),
    gradeLevel: Option.some(12),
    schoolClass: Option.none(),
    missing: [],
    ahead: Option.none(),
  },
  grades: {
    settings: { state: "DE-NI", firstGradedLevel: 8 },
    terms: [winter, earlier],
    enrollments: [{ termId: winter.id, gradeLevel: 12, courseIds: ["ma-1", "de-1"] }],
    kept: [{ termId: earlier.id, gradeLevel: 11, courseIds: ["ma-0"] }],
    carried: [],
    offerings: [],
    closures: [],
    lastRead: Option.none(),
    courses: new Map([
      ["ma-1", subject("ma-1", "Mathematik", "MA")],
      ["de-1", subject("de-1", "Deutsch", "DE")],
      ["ku-1", subject("ku-1", "Kunst", "KU")],
      ["ma-0", subject("ma-0", "Mathematik", "MA")],
    ]),
    grades: [
      { ...grade("a", "ma-1", winter.id, 12, "2026-09-18"), note: "Analysis" },
      // Kunst left the course choice after its Klausur.
      grade("b", "ku-1", winter.id, 13, "2026-10-09"),
      grade("c", "ma-0", earlier.id, 10, "2026-03-12"),
    ],
    exams: [],
    examSubjects: new Map([["ma", 1]]),
    examResults: new Map([["ma", 14]]),
  },
  homework: [
    {
      id: "hw-done",
      courseId: "de-1",
      title: "Gedicht lernen",
      description: undefined,
      dueOn: date("2026-11-02"),
      doneOn: date("2026-11-01"),
      course: "DE-G1",
      subject: Option.none(),
      photos: [],
      waiting: false,
    },
    {
      id: "hw-open",
      courseId: "ma-1",
      title: "Aufgaben 1 bis 4",
      description: typed,
      dueOn: date("2026-12-14"),
      doneOn: undefined,
      course: "MA-E1",
      subject: Option.none(),
      photos: [],
      waiting: true,
    },
  ],
  absences: {
    notebook: Notebook.Id.make("nb-lena"),
    looks: new Map(),
    refusals: [],
    replaced: [],
    terms: [earlier, winter],
    enrollments: [{ termId: winter.id, courseIds: ["ma-1", "de-1"], gradeLevel: 12 }],
    kept: [{ termId: earlier.id, gradeLevel: 11, courseIds: [Course.Id.make("ma-0")] }],
    carried: [],
    courses: new Map(),
    ofAge: false,
    codes: new Map(),
    school: {},
    absences: [
      {
        id: Absence.Id.make("1b4e28ba-2fa1-41d2-883f-0016d3cca427"),
        termId: winter.id,
        days: { start: date("2026-11-23"), end: date("2026-11-24") },
        reason: Schema.decodeSync(Absence.Reason)("krank"),
        courses: [
          {
            courseId: Course.Id.make("ma-1"),
            lessons: [date("2026-11-23"), date("2026-11-23"), date("2026-11-24")],
          },
        ],
        parentSignature: {
          id: parentSignature,
          strokes: Signature.Strokes.make("M120 210l40 0"),
          signedOn: date("2026-11-25"),
        },
        teacherSignatures: {
          [Course.Id.make("ma-1")]: {
            id: Signature.Id.make("6d1e0a4f-2c3b-4d5e-9f60-718293a4b5c6"),
            strokes: Signature.Strokes.make("M500 100l0 50"),
            signedOn: date("2026-11-26"),
            follows: parentSignature,
          },
        },
        waiting: false,
      },
    ],
  },
  refused: [],
  replaced: [],
  courses: new Map([
    ["ma-1", { subject: "Mathematik", code: "MA-E1", taught: [taught("2026-12-07", "Müller")] }],
    ["de-1", { subject: "Deutsch", code: "DE-G1", taught: [] }],
    [
      "ma-0",
      {
        subject: "Mathematik",
        code: "MA-E0",
        taught: [taught("2026-03-02", "Şahin"), taught("2026-03-09", "Kowalski")],
      },
    ],
  ]),
  now: School.now({ timeZone: School.defaultTimeZone }, Date.UTC(2026, 11, 12, 13, 5)),
  synced: Option.some(Date.UTC(2026, 11, 12, 12, 58)),
  pulling: false,
};

const texts = (document: Pdf.Document) =>
  Pdf.Document.$match(document, {
    Flow: ({ blocks, footer }) => ({ lines: blocks.map((block) => block.text), footer }),
    Sheet: () => ({ lines: [], footer: "" }),
  });

it("holds the profile, each Halbjahr's courses with their grades, the Prüfungsfächer, homework and absences", () => {
  const { lines } = texts(Entries.document(source, none));
  const at = (text: string) => lines.findIndex((line) => line.includes(text));

  assert.include(lines, "Lena Beispiel · Jahrgang 12 · Demo-Gesamtschule");
  // The earlier Halbjahr first, entered afterwards, with its course by name and teachers.
  assert.isBelow(at("2. Halbjahr 2025/26 · Jahrgang 11 · nachgetragen"), at("1. Halbjahr 2026/27"));
  assert.include(lines, "Mathematik (MA-E0) · Lehrkräfte: Kowalski, Şahin");
  assert.include(lines, "Mathematik (MA-E1) · Lehrkraft: Müller");
  assert.include(lines, "18. September 2026 · Klausur · 12 Punkte");
  assert.include(lines, "Analysis");
  assert.include(lines, "Kunst · nicht mehr gewählt");
  assert.include(lines, "P1 Mathematik · Prüfung: 14 Punkte");
  // Open homework before done, each with its text.
  assert.isBelow(at("Bis 14. Dezember 2026 · Mathematik (MA-E1)"), at("Erledigt (1)"));
  assert.include(lines, typed);
  assert.include(lines, "Bis 2. November 2026 · Deutsch (DE-G1) · erledigt am 1. November 2026");
  assert.include(lines, "23. November 2026 bis 24. November 2026 · krank · entschuldigt");
  assert.include(lines, "Mathematik (MA-E1): 3 Stunden");
  // Signatures are drawn under their absence, and the PDF says that nobody checked them.
  assert.isBelow(
    at("Unterschriften sind gezeichnet und nicht geprüft. Ob eine Fehlzeit entschuldigt ist"),
    at("Unterschrift der Eltern vom 25. November 2026"),
  );
  assert.include(lines, "Unterschrift der Lehrkraft für Mathematik vom 26. November 2026");
  // A Halbjahr without absences doesn't list itself under Fehlzeiten.
  assert.strictEqual(lines.filter((line) => line.startsWith("2. Halbjahr 2025/26")).length, 1);
});

it("names a course's teachers under a Halbjahr only from lessons inside it", () => {
  // MA-E1 lasts across both Halbjahre, and the device holds only this Halbjahr's lessons.
  const { lines } = texts(
    Entries.document(
      {
        ...source,
        grades: {
          ...source.grades,
          kept: [{ termId: earlier.id, gradeLevel: 11, courseIds: ["ma-1"] }],
          grades: [grade("c", "ma-1", earlier.id, 10, "2026-03-12")],
        },
      },
      none,
    ),
  );

  const at = (text: string) => lines.findIndex((line) => line === text);
  const current = at("1. Halbjahr 2026/27 · Jahrgang 12");

  assert.deepStrictEqual(
    lines
      .slice(at("2. Halbjahr 2025/26 · Jahrgang 11 · nachgetragen") + 1, current)
      .filter((line) => line.startsWith("Mathematik")),
    ["Mathematik (MA-E1)"],
  );
  assert.include(lines.slice(current), "Mathematik (MA-E1) · Lehrkraft: Müller");
});

it("lists a Halbjahr the student never answered for with the last courses, and not as entered afterwards", () => {
  const summer = term("2026-2", "2027-02-01", "2027-07-31", "2. Halbjahr 2026/27", "2026");
  const last = { termId: summer.id, gradeLevel: 12, courseIds: ["ma-1", "de-1"] };

  const heading = (day: string, lastRead: string) =>
    texts(
      Entries.document(
        {
          ...source,
          now: { ...source.now, date: date(day) },
          grades: {
            ...source.grades,
            terms: [winter, earlier, summer],
            carried: [last],
            lastRead: Option.some(date(lastRead)),
          },
        },
        none,
      ),
    ).lines.filter((line) => line.startsWith(summer.row.name));

  assert.deepStrictEqual(heading("2027-01-31", "2027-01-31"), []);
  assert.deepStrictEqual(heading("2027-02-01", "2027-02-01"), [
    "2. Halbjahr 2026/27 · Jahrgang 12",
  ]);
  assert.deepStrictEqual(heading("2027-08-01", "2027-08-01"), [
    "2. Halbjahr 2026/27 · Jahrgang 12",
  ]);
});

it("says in the footer when the device last synced at the school's time, and that it was still pulling", () => {
  assert.strictEqual(
    texts(Entries.document(source, none)).footer,
    "Erstellt am 12. Dezember 2026 um 14:05 Uhr auf diesem Gerät; dabei wurde nichts gesendet. Zuletzt synchronisiert am 12. Dezember 2026 um 13:58 Uhr.",
  );

  const { footer } = texts(
    Entries.document({ ...source, synced: Option.none(), pulling: true }, none),
  );

  assert.include(footer, "Dieses Gerät hat noch nie mit Studienbuch synchronisiert.");
  assert.include(footer, "Das Gerät holte gerade noch Einträge, es fehlt also vielleicht etwas.");
});

it("names who taught a course on which day, a substitution by whom it replaced", () => {
  const names = new Map([
    ["t-mue", "Müller"],
    ["t-sch", "Schmidt"],
  ]);

  const lesson = (
    on: string,
    teacherIds: ReadonlyArray<string>,
    previousTeacherIds?: ReadonlyArray<string>,
  ) => ({
    courseId: Course.Id.make("ma-1"),
    date: date(on),
    teacherIds: teacherIds.map((id) => Teacher.Id.make(id)),
    change:
      previousTeacherIds === undefined
        ? undefined
        : {
            kind: "Substitution" as const,
            previousTeacherIds: previousTeacherIds.map((id) => Teacher.Id.make(id)),
            previousRoomIds: [],
          },
  });

  assert.deepStrictEqual(
    Entries.taught(
      [
        lesson("2026-12-07", ["t-mue"]),
        lesson("2026-12-08", ["t-sch"], ["t-mue"]),
        lesson("2026-12-09", ["t-gone"]),
      ],
      names,
    ),
    new Map([["ma-1", [taught("2026-12-07", "Müller"), taught("2026-12-08", "Müller")]]]),
  );
});

// The server or this device refused them, so no list shows them and only this device has them.
it("holds each refused change as its card says it, with its text, photo and signature", () => {
  const strokes = Signature.Strokes.make("M100 100l40 0");
  const id = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

  const photo = {
    blob: "a".repeat(64),
    key: "a".repeat(43),
    type: "image/jpeg",
    width: 1536,
    height: 2048,
  };

  const rejected = (name: string, args: Outbox.Rejected["args"], tag: string): Outbox.Rejected => ({
    clientId: "phone",
    mutationId: 1,
    name,
    version: 1,
    args,
    at: 0,
    reason: { _tag: tag },
  });

  const homework = [
    rejected(
      Homework.create.name,
      { id, title: "Aufsatz", description: "Kapitel 3" },
      "Sync.NotMember",
    ),
    rejected(Homework.addPhoto.name, { id, photo }, "Homework.NotFound"),
  ];

  const grades = [
    rejected(
      Grade.add.name,
      { id: "g", courseId: "ma-1", value: 7, note: "Stochastik" },
      "Grade.CourseNotChosen",
    ),
  ];

  const absences = [
    rejected(
      Absence.sign.name,
      {
        id: source.absences.absences[0]?.id ?? "",
        signer: Absence.Parent.make({}),
        signature: { id, strokes, signedOn: "2026-12-09" },
      },
      "Absence.NotFound",
    ),
  ];

  const held: Entries.Source = {
    ...source,
    refused: [
      ...RefusedEntries.cards(homework, Refused.words(source)),
      ...RefusedEntries.cards(grades, GradeRefused.words(source.grades)),
      ...RefusedEntries.cards(absences, AbsenceRefused.words(source.absences, source.now.date)),
    ],
  };

  const image: Pdf.Image = {
    jpeg: new TextEncoder().encode("a"),
    width: 1536,
    height: 2048,
    components: 3,
  };

  const document = Entries.document(held, { found: new Map([[photo.blob, image]]), asked: false });
  const blocks = document._tag === "Flow" ? document.blocks : [];
  const from = blocks.findIndex((each) => each.text === "Nicht übernommen");

  assert.deepStrictEqual(
    blocks
      .slice(from)
      .map(({ text, indent = 0, images = [], ...each }) => [
        text,
        indent,
        images.length,
        "drawing" in each,
      ]),
    [
      ["Nicht übernommen", 0, 0, false],
      ["Neue Hausaufgabe: Aufsatz", 0, 0, false],
      ["Dein Konto hat auf dieses Notizbuch keinen Zugriff mehr.", 1, 0, false],
      ["Kapitel 3", 1, 0, false],
      ["Damit wurde auch nicht übernommen:", 1, 0, false],
      ["Foto hinzugefügt: Aufsatz", 1, 1, false],
      ["Neue Note: Mathematik, 7", 0, 0, false],
      [
        "Dieser Kurs ist in diesem Halbjahr nicht in deiner Kurswahl. Vielleicht hast du ihn auf einem anderen Gerät abgewählt.",
        1,
        0,
        false,
      ],
      ["Stochastik", 1, 0, false],
      ["Unterschrift der Eltern: Fehlzeit Mo,\u00a023.11. bis Di,\u00a024.11.", 0, 0, false],
      ["Der Eintrag dazu fehlte noch. Jetzt ist er da, versuch es noch einmal.", 1, 0, false],
      ["", 1, 0, true],
    ],
  );
  assert.deepStrictEqual(Entries.photosOf(held), [photo]);
});

it("ends with the versions this device replaced, each text whole and a signature as drawn", () => {
  const strokes = Signature.Strokes.make("M100 100l40 0");

  const document = Entries.document(
    {
      ...source,
      replaced: [
        {
          about: "Beschreibung: Aufsatz",
          sentence: "",
          texts: ["Quellen: Kapitel 3 und 4"],
          take: "",
          leave: "",
        },
        {
          about: "Gelöscht: Fehlzeit Di, 8.12.",
          sentence: "",
          texts: ["Krank"],
          signatures: [{ name: "Unterschrift der Eltern vom 9. Dezember 2026", strokes }],
          leave: "",
        },
        {
          about: "Unterschrift der Eltern: Fehlzeit Mo, 7.12.",
          sentence: "",
          texts: [],
          drawing: { strokes, day: "Mi, 9.12." },
          leave: "",
        },
      ],
    },
    none,
  );

  const blocks = document._tag === "Flow" ? document.blocks : [];
  const last = blocks.slice(blocks.findIndex((each) => each.text === "Ersetzte Fassungen"));

  assert.deepStrictEqual(
    last.map((each) => [each.text, "drawing" in each]),
    [
      ["Ersetzte Fassungen", false],
      ["Diese Texte und Unterschriften wurden auf einem deiner Geräte ersetzt.", false],
      ["Beschreibung: Aufsatz", false],
      ["Quellen: Kapitel 3 und 4", false],
      ["Gelöscht: Fehlzeit Di, 8.12.", false],
      ["Krank", false],
      ["Unterschrift der Eltern vom 9. Dezember 2026", true],
      ["Unterschrift der Eltern: Fehlzeit Mo, 7.12.", false],
      ["Mi, 9.12.", true],
    ],
  );
});

it("shows each homework's photos under it, says how many the device lacks, and those of a deleted one", () => {
  const ref = (letter: string) => ({
    blob: letter.repeat(64),
    key: letter.repeat(43),
    type: "image/jpeg",
    width: 1536,
    height: 2048,
  });

  const image = (letter: string): Pdf.Image => ({
    jpeg: new TextEncoder().encode(letter),
    width: 1536,
    height: 2048,
    components: 3,
  });

  const [done, open] = source.homework;
  assert.isDefined(done);
  assert.isDefined(open);

  const held: Entries.Source = {
    ...source,
    homework: [
      { ...open, title: "Siehe Foto", description: undefined, photos: [ref("a"), ref("b")] },
      { ...open, id: "hw-lost", title: "Zettel", photos: [ref("c")] },
      { ...done, photos: [ref("d"), ref("e"), ref("f")] },
    ],
    replaced: [
      {
        about: "Gelöscht: Aufsatz",
        sentence: "",
        texts: ["Aufsatz"],
        leave: "",
        photos: [ref("g")],
      },
    ],
  };

  const shown = (document: Pdf.Document) =>
    (document._tag === "Flow" ? document.blocks : []).flatMap(({ text, images = [] }) =>
      images.length > 0 || /fehl|nicht in dieser PDF/u.test(text)
        ? [[text, images.map(({ jpeg }) => new TextDecoder().decode(jpeg)).join("")]]
        : [],
    );

  const document = Entries.document(held, {
    found: new Map(["a", "b", "d", "g"].map((letter) => [ref(letter).blob, image(letter)])),
    asked: true,
  });

  assert.deepStrictEqual(shown(document), [
    ["Siehe Foto", "ab"],
    ["Ein Foto fehlt. Es war nicht auf diesem Gerät.", ""],
    ["Gedicht lernen", "d"],
    ["2 Fotos fehlen. Sie waren nicht auf diesem Gerät.", ""],
    ["Aufsatz", "g"],
  ]);
  assert.strictEqual(Entries.photosOf(held).length, 7);

  assert.deepStrictEqual(shown(Entries.document(held, PhotoFiles.leftOut)), [
    ["2 Fotos sind nicht in dieser PDF.", ""],
    ["Ein Foto ist nicht in dieser PDF.", ""],
    ["3 Fotos sind nicht in dieser PDF.", ""],
    ["Ein Foto ist nicht in dieser PDF.", ""],
  ]);
});

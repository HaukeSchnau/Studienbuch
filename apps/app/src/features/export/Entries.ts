import {
  CivilTime,
  CourseHistory,
  DateText,
  type GradeRules,
  type Lesson,
  type School,
  Signature,
} from "@stu/core";
import type { SignerLine } from "@stu/domain-ui/absence/AbsenceFacts";
import { AbsenceText } from "@stu/domain-ui/absence/AbsenceText";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import { SignatureText } from "@stu/domain-ui/signature/SignatureText";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";

import { Pdf } from "../../infra/pdf/Pdf.ts";
import type { PhotoFiles } from "../../infra/photos/PhotoFiles.ts";
import { AbsenceBook } from "../absences/AbsenceBook.ts";
import type { AbsencesState } from "../absences/AbsencesState.ts";
import { Gradebook } from "../grades/Gradebook.ts";
import type { HomeworkState } from "../homework/HomeworkState.ts";
import { Profile } from "../profile/Profile.ts";
import type { RefusedEntries } from "../refusals/RefusedEntries.ts";

// "Einträge sichern": the student's own entries as one PDF, made on the device from what the
// screens read. School data such as course and teacher names is written out, because it goes with
// the school when the school leaves Studienbuch (school-exit design, section 2).

export * as Entries from "./Entries.ts";

/** A course of the school as the PDF names it. */
export interface Course {
  /** The subject's name, as the screens show it, such as "Mathematik". */
  readonly subject: string;
  /** The timetable's name, such as "MA-E". */
  readonly code: string;
  /** Who taught it on which day, from the lessons the device holds (`taught`). */
  readonly taught: ReadonlyArray<Taught>;
}

/** One teacher of one lesson, by name. */
export interface Taught {
  readonly on: CivilTime.PlainDate;
  readonly name: string;
}

/**
 * Who taught each course on which day, from its lessons: for a substitution, whom it replaced. A
 * course lasts across Halbjahre and its teacher may change between them, so the day matters.
 */
export const taught = (
  lessons: ReadonlyArray<Pick<Lesson.Row, "courseId" | "date" | "teacherIds" | "change">>,
  names: ReadonlyMap<string, string>,
): ReadonlyMap<string, ReadonlyArray<Taught>> => {
  const byCourse = new Map<string, Array<Taught>>();

  for (const lesson of lessons) {
    const replaced = lesson.change?.previousTeacherIds ?? [];
    const regular = replaced.length > 0 ? replaced : lesson.teacherIds;
    const course = byCourse.get(lesson.courseId) ?? [];

    for (const id of regular) {
      const name = names.get(id);

      if (name !== undefined) course.push({ on: lesson.date, name });
    }

    byCourse.set(lesson.courseId, course);
  }

  return byCourse;
};

/** Everything the PDF holds, as the device reads it. */
export interface Source {
  readonly facts: Profile.Facts;
  readonly grades: Gradebook.Source;
  readonly homework: ReadonlyArray<HomeworkState.Stored>;
  readonly absences: AbsencesState.Reading;
  readonly courses: ReadonlyMap<string, Course>;
  /** The changes that were refused, which no list shows. */
  readonly refused: ReadonlyArray<RefusedEntries.Card>;
  /** The versions a change on this device replaced, which no list shows either. */
  readonly replaced: ReadonlyArray<ReplacedVersion>;
  /** Now at the school, when the file is made. */
  readonly now: School.Now;
  /** When the device last pulled from the server, in epoch milliseconds. */
  readonly synced: Option.Option<number>;
  /** The device is still fetching rows, so the file may lack some. */
  readonly pulling: boolean;
}

/** Whether the student entered nothing. A course choice alone is none, as the school has it too. */
export const isEmpty = ({ grades, homework, absences, refused, replaced }: Source) =>
  [grades.grades, homework, absences.absences, refused, replaced].every(
    (all) => all.length === 0,
  ) &&
  grades.examSubjects.size === 0 &&
  grades.examResults.size === 0;

const date = (day: CivilTime.PlainDate) => DateText.formal(day);

const moment = ({ date: day, time }: CivilTime.Moment) =>
  `${date(day)} um ${DateText.time(time)} Uhr`;

/** "Mathematik (MA-E1)", or `known` for a course the device no longer holds. */
const courseName = (courses: Source["courses"], id: string, known = "Ein früherer Kurs") =>
  Option.match(Option.fromNullishOr(courses.get(id)), {
    onNone: () => known,
    onSome: ({ subject, code }) => (subject === code ? subject : `${subject} (${code})`),
  });

/**
 * " · Lehrkraft: Müller" from the course's lessons within `dates`. The device holds lessons a few
 * weeks back, so an earlier Halbjahr names nobody.
 */
const taughtBy = (course: Course | undefined, dates: CivilTime.DateRange) => {
  const names = Arr.dedupe(
    (course?.taught ?? [])
      .filter(({ on }) => CivilTime.contains(dates, on))
      .map(({ name }) => name),
  ).sort((a, b) => a.localeCompare(b, "de"));

  return names.length === 0
    ? ""
    : ` · ${names.length === 1 ? "Lehrkraft" : "Lehrkräfte"}: ${names.join(", ")}`;
};

const block = (style: Pdf.Style, text: string, indent = 0): Pdf.Block => ({ style, text, indent });

/** A line that introduces the lines below it, such as a course over its grades. */
const lead = (text: string): Pdf.Block => ({ style: "body", text, keep: true });

/** "12 Punkte" or "Note 2", or the value alone where the scale isn't known. */
const grade = (value: number, scale: Option.Option<GradeRules.Graded>) =>
  Option.match(scale, {
    onNone: () => GradeText.value(value),
    onSome: (graded) =>
      graded === "Points" ? `${GradeText.value(value)} Punkte` : `Note ${GradeText.value(value)}`,
  });

const stand = (course: Gradebook.CourseBook) =>
  Option.match(GradeText.stand(course.standing), {
    onNone: () => "Noch kein Stand",
    onSome: ({ label, text, approx }) => `${label} ${approx ? "≈ " : ""}${text}`,
  });

const halbjahr = (term: Gradebook.TermBook, source: Source): ReadonlyArray<Pdf.Block> => {
  const scale = Gradebook.scale(term);

  return [
    block(
      "subheading",
      [
        term.name,
        `Jahrgang ${String(term.gradeLevel)}`,
        ...(source.grades.kept.some(({ termId }) => termId === term.id) && term.editable
          ? ["nachgetragen"]
          : []),
      ].join(" · "),
    ),
    ...term.courses.flatMap((course) => [
      lead(
        `${courseName(source.courses, course.id, course.subject)}${taughtBy(source.courses.get(course.id), term.dates)}${course.chosen ? "" : " · nicht mehr gewählt"}`,
      ),
      block("note", course.entries.length === 0 ? "Noch keine Noten" : stand(course), 1),
      ...course.entries.flatMap((entry) => [
        block(
          "body",
          [
            date(entry.date),
            GradeText.title(entry),
            grade(
              entry.value,
              Option.orElse(Option.fromNullishOr(entry.otherScale), () => scale),
            ),
          ].join(" · "),
          1,
        ),
        ...(entry.note === undefined || entry.note.trim() === ""
          ? []
          : [block("note", entry.note, 2)]),
        ...(entry.otherScale === undefined
          ? []
          : [block("note", GradeText.apart(entry.otherScale), 2)]),
      ]),
    ]),
    ...Option.toArray(
      Option.map(term.average, (average) =>
        block(
          "note",
          `Schnitt ${average.estimated ? "≈ " : ""}${GradeText.decimal(average.value)} ${GradeText.counted(average)}`,
        ),
      ),
    ),
  ];
};

const examSubjects = (source: Source): ReadonlyArray<Pdf.Block> => {
  const marked = Arr.sort(
    [...source.grades.examSubjects],
    Order.mapInput(Order.Number, ([, mark]: readonly [string, GradeRules.ExamSubject]) => mark),
  );

  if (marked.length === 0) return [];

  return [
    block("heading", "Prüfungsfächer"),
    ...marked.map(([subjectId, mark]) =>
      block(
        "body",
        [
          `${GradeText.examSubject(mark)} ${Gradebook.subjectName(source.grades.courses, subjectId) ?? "Ein früheres Fach"}`,
          ...Option.toArray(
            Option.map(
              Option.fromNullishOr(source.grades.examResults.get(subjectId)),
              (result) => `Prüfung: ${grade(result, Option.some("Points"))}`,
            ),
          ),
        ].join(" · "),
      ),
    ),
  ];
};

const byDue = Order.mapInput(CivilTime.order, (item: HomeworkState.Stored) => item.dueOn);

/** The photos a PDF shows. `leftOut`: the student wanted it without them. */
export type Photos = Pick<PhotoFiles.Read, "found" | "asked"> & { readonly leftOut?: boolean };

/** `blocks` with the photos of `refs` under the last of them, and a note for those that lack. */
const withPhotos = (
  blocks: Arr.NonEmptyReadonlyArray<Pdf.Block>,
  refs: HomeworkState.Stored["photos"],
  { found, leftOut = false }: Photos,
): ReadonlyArray<Pdf.Block> => {
  const images = refs.flatMap(({ blob }) => Option.toArray(Option.fromNullishOr(found.get(blob))));
  const missing = refs.length - images.length;

  return [
    ...Arr.initNonEmpty(blocks),
    { ...Arr.lastNonEmpty(blocks), images },
    ...(missing === 0
      ? []
      : [
          block(
            "note",
            leftOut
              ? missing === 1
                ? "Ein Foto ist nicht in dieser PDF."
                : `${String(missing)} Fotos sind nicht in dieser PDF.`
              : missing === 1
                ? "Ein Foto fehlt. Es war nicht auf diesem Gerät."
                : `${String(missing)} Fotos fehlen. Sie waren nicht auf diesem Gerät.`,
            1,
          ),
        ]),
  ];
};

/** Every photo the PDF shows, each once. */
export const photosOf = ({ homework, refused, replaced }: Source) => [
  ...new Map(
    [...homework, ...refused.flatMap((card) => [card, ...card.hanging]), ...replaced].flatMap(
      ({ photos = [] }) => photos.map((ref) => [ref.blob, ref]),
    ),
  ).values(),
];

const homework = (source: Source, photos: Photos): ReadonlyArray<Pdf.Block> => {
  const open = Arr.sort(
    source.homework.filter((item) => item.doneOn === undefined),
    byDue,
  );

  const done = Arr.sort(
    source.homework.filter((item) => item.doneOn !== undefined),
    Order.flip(byDue),
  );

  const item = (each: HomeworkState.Stored) => [
    lead(
      [
        `Bis ${date(each.dueOn)}`,
        courseName(source.courses, each.courseId),
        ...(each.doneOn === undefined ? [] : [`erledigt am ${date(each.doneOn)}`]),
      ].join(" · "),
    ),
    ...withPhotos(
      [
        block("body", each.title, 1),
        ...(each.description === undefined || each.description.trim() === ""
          ? []
          : [block("body", each.description, 1)]),
      ],
      each.photos,
      photos,
    ),
  ];

  return [
    block("heading", "Hausaufgaben"),
    ...(source.homework.length === 0 ? [block("note", "Keine Hausaufgaben eingetragen")] : []),
    ...(open.length === 0 ? [] : [block("subheading", `Offen (${String(open.length)})`)]),
    ...open.flatMap(item),
    ...(done.length === 0 ? [] : [block("subheading", `Erledigt (${String(done.length)})`)]),
    ...done.flatMap(item),
  ];
};

// One that no longer counts stays out: on paper nothing would tell it from one that does.
const signature = ({ whose, drawn, status }: SignerLine) =>
  drawn === undefined || status !== "Signed"
    ? []
    : [
        {
          ...block("note", `${SignatureText.of(whose)} vom ${date(drawn.signedOn)}`, 1),
          drawing: { ...Signature.box, strokes: Signature.points(drawn.strokes) },
        },
      ];

const absences = (source: Source): ReadonlyArray<Pdf.Block> => {
  const held = source.absences;
  const courses = [...source.courses];

  const read = {
    ...held,
    enrollments: CourseHistory.takenBy(held, source.now.date, held.absences),
    courses: new Map(courses.map(([id, { subject }]) => [id, subject])),
    codes: new Map(courses.map(([id, { code }]) => [id, code])),
  };

  const terms = AbsenceBook.terms(read).filter((term) => term.absences.length > 0);

  return [
    block("heading", "Fehlzeiten"),
    ...(terms.length === 0 ? [block("note", "Keine Fehlzeiten eingetragen")] : []),
    ...(terms.some((term) => term.absences.some(AbsenceBook.signed))
      ? [block("note", SignatureText.unverified)]
      : []),
    ...terms.flatMap((term) => [
      block(
        "subheading",
        `${term.name} · ${AbsenceText.lessons(term.counted.lessons)} ${AbsenceText.onDays(term.counted.days)}`,
      ),
      ...term.absences.flatMap((absence) => {
        const line = AbsenceBook.line(absence, read);

        return [
          lead(
            `${
              CivilTime.order(absence.days.start, absence.days.end) === 0
                ? date(absence.days.start)
                : `${date(absence.days.start)} bis ${date(absence.days.end)}`
            }${line.reason === undefined ? "" : ` · ${line.reason}`}${line.excused ? " · entschuldigt" : ""}`,
          ),
          block(
            "note",
            absence.courses
              .map(
                ({ courseId, lessons }) =>
                  `${courseName(source.courses, courseId)}: ${AbsenceText.lessons(lessons.length)}`,
              )
              .join(", "),
            1,
          ),
          ...line.signers.flatMap(signature),
        ];
      }),
    ]),
  ];
};

const drawn = (strokes: Signature.Strokes) => ({
  ...Signature.box,
  strokes: Signature.points(strokes),
});

/** Beside what is in the notebook: each refused change as its card says it, with what it brought. */
const refused = (source: Source, photos: Photos): ReadonlyArray<Pdf.Block> => {
  const change = (
    { about, text, photos: refs, drawing }: RefusedEntries.Told,
    indent: number,
    why?: string,
  ) => [
    ...withPhotos(
      [
        { ...lead(about), indent },
        ...(why === undefined ? [] : [block("note", why, indent + 1)]),
        ...(text === undefined || text.trim() === "" ? [] : [block("body", text, indent + 1)]),
      ],
      refs,
      photos,
    ),
    ...Option.toArray(
      Option.map(drawing, (strokes) => ({
        ...block("note", "", indent + 1),
        drawing: drawn(strokes),
      })),
    ),
  ];

  return source.refused.length === 0
    ? []
    : [
        block("heading", RefusalText.title),
        ...source.refused.flatMap((card) => [
          ...change(card, 0, card.sentence),
          ...(card.hanging.length === 0
            ? []
            : [
                { ...block("note", RefusalText.hanging, 1), keep: true },
                ...card.hanging.flatMap((each) => change(each, 1)),
              ]),
        ]),
      ];
};

/** Last, after what is in the notebook and what was refused. */
const replaced = (source: Source, photos: Photos): ReadonlyArray<Pdf.Block> =>
  source.replaced.length === 0
    ? []
    : [
        block("heading", "Ersetzte Fassungen"),
        block("note", "Diese Texte und Unterschriften wurden auf einem deiner Geräte ersetzt."),
        ...source.replaced.flatMap(
          ({ about, texts, signatures = [], drawing, photos: refs = [] }) => [
            ...withPhotos(
              [lead(about), ...texts.map((text) => block("body", text, 1))],
              refs,
              photos,
            ),
            ...[
              ...signatures,
              ...(drawing === undefined ? [] : [{ name: drawing.day, strokes: drawing.strokes }]),
            ].map(({ name, strokes }) => ({
              ...block("note", name, 1),
              drawing: drawn(strokes),
            })),
          ],
        ),
      ];

/**
 * What the screen says after a file that lacks photos. Words approved by the legal thread on
 * 26.12.2026. `again` is for a device where another try may help, which the last step at a school's
 * end isn't.
 */
export const lacking = (missing: number, again: boolean) => {
  const one = missing === 1;

  return [
    one
      ? "In der PDF fehlt ein Foto, weil es nicht auf diesem Gerät ist."
      : `In der PDF fehlen ${String(missing)} Fotos, weil sie nicht auf diesem Gerät sind.`,
    again
      ? "Versuch es noch einmal, wenn du Internet hast, oder sichere deine Einträge auf einem anderen Gerät."
      : one
        ? "Vielleicht ist es noch auf einem anderen Gerät."
        : "Vielleicht sind sie noch auf einem anderen Gerät.",
  ].join(" ");
};

/**
 * What the screen says after a save that failed, or of which the device doesn't know (`known`). `last` is
 * the last step at a school's end. Words approved by the legal thread on 26.12.2026.
 */
export const notSaved = (known: boolean, last: boolean) =>
  [
    known
      ? "Deine Einträge wurden gerade nicht gesichert, weil sich die Druckansicht nicht geöffnet hat. Versuch es noch einmal."
      : "Dieses Gerät weiß nicht, ob deine Einträge gesichert wurden. Schau nach, ob du die PDF hast. Versuch es sonst noch einmal.",
    ...(last ? ["Tipp erst auf „Weiter“, wenn du die PDF hast."] : []),
  ].join(" ");

/** The file's name, with the day it was made. */
export const fileName = (now: School.Now) =>
  `Studienbuch-Eintraege-${CivilTime.format(now.date)}.pdf`;

/** The PDF of everything the device holds of the notebook. */
export const document = (source: Source, photos: Photos): Pdf.Document => {
  const placement = [
    ...Option.toArray(source.facts.name),
    ...Option.toArray(Profile.placement(source.facts)),
    ...Option.toArray(source.facts.school),
  ];

  const books = Gradebook.terms(source.grades, source.now.date);

  const footer = [
    `Erstellt am ${moment(source.now)} auf diesem Gerät${photos.asked ? "" : "; dabei wurde nichts gesendet"}.`,
    Option.match(source.synced, {
      onNone: () => "Dieses Gerät hat noch nie mit Studienbuch synchronisiert.",
      onSome: (at) =>
        `Zuletzt synchronisiert am ${moment(CivilTime.momentIn(at, source.now.timeZone))}.`,
    }),
    ...(source.pulling
      ? ["Das Gerät holte gerade noch Einträge, es fehlt also vielleicht etwas."]
      : []),
  ].join(" ");

  return Pdf.Document.Flow({
    title: "Meine Einträge in Studienbuch",
    footer,
    blocks: [
      block("title", "Meine Einträge in Studienbuch"),
      ...(placement.length === 0 ? [] : [block("body", placement.join(" · "))]),
      block("heading", "Kurse und Noten"),
      ...(books.length === 0 ? [block("note", "Keine Kurse eingetragen")] : []),
      ...books.flatMap((term) => halbjahr(term, source)),
      ...examSubjects(source),
      ...homework(source, photos),
      ...absences(source),
      ...refused(source, photos),
      ...replaced(source, photos),
    ],
  });
};

/**
 * From an import's result to what a publish writes (m2-import-path.md, section 4): `Schools.Data`
 * and `Schools.Removals`. It is pure, so the harness and the nightly self-check project without a
 * database. Only the profile's grade levels enter, a lesson's text only as a stock phrase, and an
 * exam without who sits it.
 */
import {
  CivilTime,
  Closure,
  Course,
  CourseOffering,
  Exam,
  Lesson,
  Room,
  SchoolClass,
  SchoolYear,
  Subject,
  Teacher,
  Term,
  WeekLabel,
} from "@stu/core";
import type { Sync } from "@stu/sync";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import type { Schools } from "../school/Schools.ts";
import { ClosureName } from "./ClosureName.ts";
import { ImportIds } from "./ImportIds.ts";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { Retention } from "./Retention.ts";
import { SchoolImport } from "./SchoolImport.ts";

export * as Projection from "./Projection.ts";

/**
 * A published lesson, exam or closure that a snapshot lacked without evidence of where it went. It goes
 * when the next snapshot that covers it lacks it too, so one wrong answer never deletes.
 */
export const Candidate = Schema.Struct({
  /** What has to be read again completely. An exam stands in its day's timetables, as lessons do. */
  rows: Schema.Literals(["lessons", "closures"]),
  id: Schema.String,
  start: SchoolImport.Day,
  end: SchoolImport.Day,
});

export type Candidate = typeof Candidate.Type;

export interface Input {
  readonly profile: SchoolProfile.SchoolProfile;
  /** What the last publish left, as `SchoolImport.apply` made it, without covers. */
  readonly previous: SchoolImport.ImportResult;
  /** This run's result, with its own covers. */
  readonly result: SchoolImport.ImportResult;
  /** What the last publish left waiting for a second snapshot. */
  readonly pending: ReadonlyArray<Candidate>;
  /** The school's date when the snapshot was read. Nothing before it changes. */
  readonly today: CivilTime.PlainDate;
}

export interface Projection {
  /** What the import knows once `result` lands on `previous`, as `SchoolImport.apply` makes it. */
  readonly state: SchoolImport.ImportResult;
  readonly data: Schools.Data;
  readonly removals: Schools.Removals;
  /** What waits for the next snapshot, for the checkpoint. */
  readonly pending: ReadonlyArray<Candidate>;
  /** Rows a table's codec refused, which stay out of the publish, by table and id. */
  readonly rejected: ReadonlyArray<{ readonly table: string; readonly id: string }>;
}

type Encoded<T extends Sync.Any> = Schema.Struct.Encoded<T["fields"]>;

/** Each row by its id, in its encoded form, without those its table's codec refuses. */
const tableOf = <T extends Sync.Any>(
  table: T,
  rows: ReadonlyArray<readonly [string, Encoded<T>]>,
  rejected: Array<{ readonly table: string; readonly id: string }>,
): { readonly [id: string]: Encoded<T> } => {
  const decodes = Schema.decodeUnknownOption(table.codec);

  return Object.fromEntries(
    rows.filter(([id, row]) => {
      const ok = Option.isSome(decodes(row));

      if (!ok) rejected.push({ table: table.name, id });

      return ok;
    }),
  );
};

/** Ids of WebUntis entries the result's links say a row came from. */
const entryIds = (result: SchoolImport.ImportResult) => {
  const ids = new Map<string, ReadonlyArray<number>>();

  for (const link of result.links) {
    ids.set(
      link.id,
      link.refs.flatMap((ref) => (ref._tag === "Entry" ? ref.ids : [])),
    );
  }

  return ids;
};

/**
 * The lessons of `previous` that `result` is evidence are gone. One goes at once when every view
 * shows its WebUntis entries in one other slot, with a lesson of its own course there. Anything
 * else, such as a renumbered entry or views that disagree, waits for the next snapshot. A row the
 * publish refuses is no evidence, and its day deletes nothing.
 */
const missingLessons = (
  input: Input,
  today: string,
  refused: ReadonlySet<string>,
  deletable: (date: string) => boolean,
) => {
  const { previous, result } = input;
  const present = new Set(result.lessons.map(({ id }) => id));
  const before = entryIds(previous);
  const after = entryIds(result);
  const claims = new Map<number, Array<SchoolImport.ImportedLesson>>();

  for (const lesson of result.lessons) {
    if (refused.has(lesson.id)) continue;

    for (const id of after.get(lesson.id) ?? []) {
      claims.set(id, [...(claims.get(id) ?? []), lesson]);
    }
  }

  const missing = previous.lessons.filter(
    (lesson) => today <= lesson.date && !present.has(lesson.id) && deletable(lesson.date),
  );

  const moved = new Set(
    missing.flatMap((lesson) => {
      const ids = before.get(lesson.id) ?? [];
      const claimed = ids.flatMap((id) => claims.get(id) ?? []);

      // An entry of a joint lesson that no lesson claims may be gone or renumbered, which only a
      // second snapshot tells apart.
      if (ids.some((id) => !claims.has(id))) return [];
      const slots = new Set(claimed.map(({ date, start }) => `${date} ${start}`));

      const ofCourse = new Set(
        claimed.flatMap(({ id, courseId }) => (courseId === lesson.courseId ? [id] : [])),
      );

      return slots.size === 1 && ofCourse.size === 1 ? [lesson.id] : [];
    }),
  );

  return {
    moved,
    candidates: missing.flatMap(({ id, date }): ReadonlyArray<Candidate> =>
      moved.has(id) ? [] : [{ rows: "lessons", id, start: date, end: date }],
    ),
  };
};

const dateOf = Schema.decodeUnknownOption(CivilTime.PlainDate);

/** The parts of `dates` from `start` to `end`. */
const within = (
  dates: ReadonlyArray<CivilTime.DateRange>,
  start: string,
  end: string,
): ReadonlyArray<CivilTime.DateRange> =>
  dates.flatMap((range) => {
    const from = CivilTime.format(range.start) < start ? dateOf(start) : Option.some(range.start);
    const to = end < CivilTime.format(range.end) ? dateOf(end) : Option.some(range.end);

    return Option.isSome(from) && Option.isSome(to) && CivilTime.order(from.value, to.value) <= 0
      ? [{ start: from.value, end: to.value }]
      : [];
  });

/**
 * Removals at once, the candidates from the last snapshot this one confirms, the next ones, and
 * every lesson that `Retention` lets expire. A closure counts as listed only when it enters the
 * publish, so a malformed one removes nothing, and a confirmed one loses only the dates both
 * snapshots covered.
 */
const removalsOf = (
  input: Input,
  published: Schools.Data,
  refused: ReadonlySet<string>,
  refusedExams: ReadonlySet<string>,
) => {
  const { previous, result } = input;
  const today = CivilTime.format(input.today);

  const blocked = new Set(
    result.lessons.flatMap(({ id, date }) => (refused.has(id) ? [date] : [])),
  );

  // Lessons are of one day, so a day with a row the publish refuses deletes none of them.
  const deletes = (rows: Candidate["rows"], start: string, end: string) =>
    SchoolImport.deletes(result, rows, start, end) && (rows !== "lessons" || !blocked.has(start));

  const lessons = missingLessons(input, today, refused, (date) => deletes("lessons", date, date));

  const presentClosures = new Set(
    result.closures.flatMap(({ id }) => (id in published.closures ? [id] : [])),
  );

  const listed = new Set(result.closures.map(({ id }) => id));
  const present = new Set([...[...result.lessons, ...result.exams].map(({ id }) => id), ...listed]);

  const examCandidates = previous.exams
    .filter(({ id, date }) => today <= date && !present.has(id) && deletes("lessons", date, date))
    .map(({ id, date }): Candidate => ({ rows: "lessons", id, start: date, end: date }));

  const closureCandidates = previous.closures
    .filter(
      (closure) =>
        today <= closure.end &&
        !listed.has(closure.id) &&
        SchoolImport.deletes(result, "closures", closure.start, closure.end),
    )
    .map(({ id, start, end }): Candidate => ({ rows: "closures", id, start, end }));

  const confirmed = new Map<string, Candidate>();
  const waiting: Array<Candidate> = [];

  for (const candidate of input.pending) {
    if (candidate.end < today || present.has(candidate.id)) continue;

    if (deletes(candidate.rows, candidate.start, candidate.end)) {
      confirmed.set(candidate.id, candidate);
    } else {
      waiting.push(candidate);
    }
  }

  const pending = new Map(
    [...waiting, ...lessons.candidates, ...examCandidates, ...closureCandidates].flatMap(
      (candidate) =>
        confirmed.has(candidate.id)
          ? []
          : [[`${candidate.rows} ${candidate.id}`, candidate] as const],
    ),
  );

  const expired = Retention.expired(input.today);

  const unlabelled = new Set(
    result.weeks.flatMap(({ week, label }) => (label === undefined ? [week] : [])),
  );

  const removals: Schools.Removals = {
    today: input.today,
    // An expired lesson goes with its change, whatever the snapshot says.
    lesson: (entry) => expired(entry) || lessons.moved.has(entry.id) || confirmed.has(entry.id),
    // WebUntis's list answers for every exam at once, whoever published it, and one of the list goes at once
    // for the class timetables. One of those waits as a lesson does. Past exams stay.
    exam: ({ id, row }) => {
      const date = CivilTime.format(row.date);

      const isGone =
        SchoolImport.deletes(result, "exams", date) &&
        (ImportIds.isListedExam(id) || input.profile.readsExams || confirmed.has(id));

      return (
        today <= date &&
        !refusedExams.has(id) &&
        (isGone || SchoolImport.replaces(result, id, { ...row, date }))
      );
    },
    // A week the run read keeps no label the profile no longer gives it.
    weekLabel: ({ id }) => unlabelled.has(id),
    // A closure WebUntis still lists may lose the dates it no longer names, when the holiday read
    // covers all of them.
    closureDates: ({ id, row }) => {
      const gone = confirmed.get(id);

      // Two holiday reads lacked the whole closure, so its published dates from today that they
      // cover go, also those a snapshot that couldn't remove them took out of `previous` already.
      if (gone !== undefined) {
        return result.covers.flatMap((cover) =>
          cover.rows === "closures"
            ? within(row.dates, today < cover.start ? cover.start : today, cover.end)
            : [],
        );
      }

      const first = row.dates[0];
      const last = row.dates.at(-1);

      return presentClosures.has(id) &&
        first !== undefined &&
        last !== undefined &&
        SchoolImport.deletes(
          result,
          "closures",
          CivilTime.format(first.start),
          CivilTime.format(last.end),
        )
        ? row.dates
        : [];
    },
  };

  return { removals, pending: [...pending.values()] };
};

// A table's codec refuses a field that is present and undefined, so rows leave such fields out.

const courseRow = ({ name, subjectId, level }: typeof SchoolImport.ImportedCourse.Type) => {
  const row: Encoded<typeof Course.Row> = subjectId === undefined ? { name } : { name, subjectId };

  return level === undefined ? row : { ...row, level };
};

const offeringRow = (offering: SchoolImport.ImportedOffering) => {
  const { courseId, termId, gradeLevels, classIds, groupKey, teacherIds } = offering;
  const row = { courseId, termId, gradeLevels, classIds };
  const taught = teacherIds === undefined ? row : { ...row, teacherIds };

  return groupKey === undefined ? taught : { ...taught, groupKey };
};

/**
 * The offerings with who teaches them by the regular lessons of their term, in one order. The
 * state holds only lessons from today on, so while none of them is regular, as before holidays or
 * while a teacher is ill, the last known stay. They go once the school year is over.
 */
const withTeachers = (
  state: SchoolImport.ImportResult,
  today: string,
): ReadonlyArray<SchoolImport.ImportedOffering> => {
  const years = new Map(state.schoolYears.map((year) => [year.id, year]));
  const terms = new Map(state.terms.map((term) => [term.id, term]));

  const regular = Arr.groupBy(
    state.lessons.filter(({ status }) => status === "Regular"),
    ({ courseId }) => courseId,
  );

  return state.offerings.map(({ teacherIds: known, ...offering }) => {
    const term = terms.get(offering.termId);
    const year = term === undefined ? undefined : years.get(term.schoolYearId);

    if (term === undefined || year === undefined || year.end < today) return offering;

    const taught = (regular[offering.courseId] ?? []).flatMap(({ date, teacherIds }) =>
      term.start <= date && date <= term.end
        ? // The publish refuses a lesson with a malformed id, and it teaches nobody here either.
          teacherIds.flatMap((id) => Option.toArray(Teacher.Id.makeOption(id)))
        : [],
    );

    const teacherIds = taught.length === 0 ? known : Arr.sort(Arr.dedupe(taught), Order.String);

    return teacherIds === undefined ? offering : { ...offering, teacherIds };
  });
};

/** The lesson with WebUntis's text only when it is one of the profile's stock phrases. */
export const withStockPhrase = (
  profile: SchoolProfile.SchoolProfile,
  lesson: SchoolImport.ImportedLesson,
): SchoolImport.ImportedLesson => {
  const { change, ...fields } = lesson;

  // A table's codec refuses a field that is present and undefined, which the import's rows have.
  if (change === undefined) return fields;

  const { text, ...rest } = change;

  const phrase = Option.flatMap(Option.fromUndefinedOr(text), (each) =>
    SchoolProfile.stockPhrase(profile, each),
  );

  return { ...fields, change: Option.isSome(phrase) ? { ...rest, text: phrase.value } : rest };
};

const lessonRow = (
  profile: SchoolProfile.SchoolProfile,
  lesson: SchoolImport.ImportedLesson,
): Encoded<typeof Lesson.Row> => {
  const { id: _, ...row } = withStockPhrase(profile, lesson);

  return row;
};

const examRow = (exam: SchoolImport.ImportedExam): Encoded<typeof Exam.Row> => {
  const { id: _, ...row } = exam;

  return row;
};

/** Rows by their course's id, as `Schools.Data` holds lessons and exams. */
const byCourse = <T extends Sync.Any>(
  table: T,
  rows: ReadonlyArray<readonly [string, Encoded<T> & { readonly courseId: string }]>,
  rejected: Array<{ readonly table: string; readonly id: string }>,
) => {
  const grouped = new Map<string, Array<readonly [string, Encoded<T>]>>();

  for (const [id, row] of rows) {
    grouped.set(row.courseId, [...(grouped.get(row.courseId) ?? []), [id, row]]);
  }

  return Object.fromEntries(
    [...grouped].map(([course, ofCourse]) => [course, tableOf(table, ofCourse, rejected)]),
  );
};

export const project = (input: Input): Projection => {
  const { profile } = input;
  const applied = SchoolImport.apply(input.previous, input.result);

  const state = {
    ...applied,
    offerings: withTeachers(applied, CivilTime.format(input.today)),
  };

  const grades = new Set<number>(profile.gradeLevels);
  const rejected: Array<{ readonly table: string; readonly id: string }> = [];

  const classes = state.classes.filter(({ gradeLevel }) => grades.has(gradeLevel));
  const classIds = new Set<string>(classes.map(({ id }) => id));

  // An offering enters with the profile's grade levels and classes only. One that named classes
  // and keeps none isn't for the upper school, rather than for every class of it.
  const offerings = state.offerings.flatMap((offering) => {
    const gradeLevels = offering.gradeLevels.filter((grade) => grades.has(grade));
    const ofClasses = offering.classIds.filter((id) => classIds.has(id));

    return gradeLevels.length === 0 || (offering.classIds.length > 0 && ofClasses.length === 0)
      ? []
      : [{ ...offering, gradeLevels, classIds: ofClasses }];
  });

  const courseIds = new Set<string>(offerings.map(({ courseId }) => courseId));
  const courses = state.courses.filter(({ id }) => courseIds.has(id));
  const lessons = state.lessons.filter(({ courseId }) => courseIds.has(courseId));
  const exams = state.exams.filter(({ courseId }) => courseIds.has(courseId));
  const subjectIds = new Set(courses.flatMap(({ subjectId }) => subjectId ?? []));

  const named = (pick: (lesson: SchoolImport.ImportedLesson) => ReadonlyArray<string>) =>
    new Set(lessons.flatMap(pick));

  const teacherIds = new Set([
    ...named((lesson) => [...lesson.teacherIds, ...(lesson.change?.previousTeacherIds ?? [])]),
    ...offerings.flatMap((offering) => offering.teacherIds ?? []),
  ]);

  const roomIds = named((lesson) => [...lesson.roomIds, ...(lesson.change?.previousRoomIds ?? [])]);

  const data: Schools.Data = {
    id: profile.id,
    school: profile.school,
    schoolYears: tableOf(
      SchoolYear.Row,
      state.schoolYears.map(({ id, name, start, end }) => [id, { name, dates: { start, end } }]),
      rejected,
    ),
    terms: tableOf(
      Term.Row,
      state.terms.map(({ id, schoolYearId, name, start, end }) => [
        id,
        { schoolYearId, name, dates: { start, end } },
      ]),
      rejected,
    ),
    subjects: tableOf(
      Subject.Row,
      state.subjects
        .filter(({ id }) => subjectIds.has(id))
        .map(({ id, name, shortName }) => [
          id,
          Option.match(profile.subjectKind(shortName), {
            onNone: () => ({ name, shortName }),
            onSome: (kind) => ({ name, shortName, kind }),
          }),
        ]),
      rejected,
    ),
    classes: tableOf(
      SchoolClass.Row,
      classes.map(({ id, ...row }) => [id, row]),
      rejected,
    ),
    courses: tableOf(
      Course.Row,
      courses.map((course) => [course.id, courseRow(course)]),
      rejected,
    ),
    offerings: tableOf(
      CourseOffering.Row,
      offerings.map((offering) => [offering.id, offeringRow(offering)]),
      rejected,
    ),
    teachers: tableOf(
      Teacher.Row,
      state.teachers.filter(({ id }) => teacherIds.has(id)).map(({ id, ...row }) => [id, row]),
      rejected,
    ),
    rooms: tableOf(
      Room.Row,
      state.rooms.filter(({ id }) => roomIds.has(id)).map(({ id, ...row }) => [id, row]),
      rejected,
    ),
    closures: tableOf(
      Closure.Row,
      state.closures.map((closure) => [
        closure.id,
        {
          name: ClosureName.readable(closure, profile.school.state),
          dates: [{ start: closure.start, end: closure.end }],
        },
      ]),
      rejected,
    ),
    weekLabels: tableOf(
      WeekLabel.Row,
      state.weeks.flatMap(({ week, label }) =>
        label === undefined
          ? []
          : Option.match(ImportIds.weekLabel(week), {
              onNone: () => {
                rejected.push({ table: WeekLabel.Row.name, id: week });

                return [];
              },
              onSome: (id) => [[id, { label }] as const],
            }),
      ),
      rejected,
    ),
    lessons: byCourse(
      Lesson.Row,
      lessons.map((lesson) => [lesson.id, lessonRow(profile, lesson)] as const),
      rejected,
    ),
    exams: byCourse(
      Exam.Row,
      exams.map((exam) => [exam.id, examRow(exam)] as const),
      rejected,
    ),
  };

  const refusedOf = (table: Sync.Any) =>
    new Set(rejected.flatMap((each) => (each.table === table.name ? [each.id] : [])));

  return {
    state,
    data,
    ...removalsOf(input, data, refusedOf(Lesson.Row), refusedOf(Exam.Row)),
    rejected,
  };
};

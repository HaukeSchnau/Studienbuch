/**
 * The import M2.2 improves against the corpus (m2-import-corpus.md, section 8): lessons from the
 * class views of the profile's grade levels, a course per Kopplung and per parallel group
 * (`CourseKey`), no rosters, and week labels, events and outings as the profile tells them. It reads
 * the window a week at a time and deletes only what it read completely.
 */
import { WebUntisClient } from "@schnau/webuntis-api";
import type { TimetableEntry, TimetableEntryDay } from "@schnau/webuntis-api/schemas";
import { CivilTime, type Course, CourseOffering, type Lesson, SchoolYear } from "@stu/core";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import { CourseFiling } from "./CourseFiling.ts";
import { CourseKey } from "./CourseKey.ts";
import { ImportIds } from "./ImportIds.ts";
import { Plan } from "./Plan.ts";
import { PlanExams } from "./PlanExams.ts";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { SchoolImport } from "./SchoolImport.ts";
import { WebUntisEntry } from "./WebUntisEntry.ts";
import { WrittenBeside } from "./WrittenBeside.ts";

export * as NaiveImport from "./NaiveImport.ts";

const later = Order.max(CivilTime.order);
const earlier = Order.min(CivilTime.order);

/** The window's days up to `last`, as reads of at most one ISO week each. */
const weeksOf = (start: CivilTime.PlainDate, last: CivilTime.PlainDate) => {
  const weeks: Array<{
    start: string;
    end: string;
    days: ReadonlyArray<string>;
    weekdays: ReadonlyArray<string>;
    week: string;
  }> = [];

  for (let first = start; CivilTime.order(first, last) <= 0;) {
    const sunday = CivilTime.addDays(first, 7 - CivilTime.dayOfWeek(first));
    const end = CivilTime.order(sunday, last) <= 0 ? sunday : last;
    const days: Array<string> = [];
    const weekdays: Array<string> = [];

    for (let day = first; CivilTime.order(day, end) <= 0; day = CivilTime.addDays(day, 1)) {
      days.push(CivilTime.format(day));

      if (CivilTime.dayOfWeek(day) <= 5) weekdays.push(CivilTime.format(day));
    }

    weeks.push({
      start: CivilTime.format(first),
      end: CivilTime.format(end),
      days,
      weekdays,
      week: CivilTime.isoWeek(first),
    });

    first = CivilTime.addDays(end, 1);
  }

  return weeks;
};

/** The runs of consecutive `days` that `answered` holds, as ranges. */
const runsOf = (days: ReadonlyArray<string>, answered: (day: string) => boolean) => {
  const runs: Array<{ start: string; end: string }> = [];
  let open = false;

  for (const day of days) {
    const last = runs.at(-1);

    if (!answered(day)) open = false;
    else if (open && last !== undefined) last.end = day;
    else {
      runs.push({ start: day, end: day });
      open = true;
    }
  }

  return runs;
};

/** Our ids for the names WebUntis gave, through the directory. A name it lacks is dropped. */
const idsFor = (
  names: ReadonlyArray<string>,
  directory: ReadonlyMap<string, number>,
  toId: (id: number) => string,
) =>
  names.flatMap((name) => {
    const id = directory.get(name);

    return id === undefined ? [] : [toId(id)];
  });

/**
 * What changed about a lesson, with the school's text. A teacher who is gone makes a substitution
 * only when somebody takes over, which only the entry can tell: a lesson drops a substitute whom the
 * directory lacks.
 */
const changeOf = (
  profile: SchoolProfile.SchoolProfile,
  entry: TimetableEntry,
  status: Lesson.Status,
): Pick<NonNullable<SchoolImport.ImportedLesson["change"]>, "kind" | "text"> => {
  const text = entry.substitutionText ?? undefined;

  if (status === "Cancelled") return { kind: "Cancelled", text };

  const phrase = Option.getOrUndefined(SchoolProfile.stockPhrase(profile, text ?? ""));

  if (phrase === "Freisetzung") return { kind: "Released", text };

  const teachers = WebUntisEntry.names(entry, "TEACHER");

  if (teachers.removed.length > 0) {
    if (teachers.current.length > 0) return { kind: "Substitution", text };

    // The word would promise somebody whom the plan doesn't name.
    return { kind: "Other", text: phrase === "Vertretung" ? undefined : text };
  }

  const isMoved = WebUntisEntry.names(entry, "ROOM").removed.length > 0;

  return { kind: isMoved ? "RoomChange" : "Other", text };
};

/**
 * Whether the school wrote words beside a changed entry that `change.text` will not show: in its
 * substitution text or its note for everyone.
 */
const hasOtherText = (profile: SchoolProfile.SchoolProfile, entry: TimetableEntry) => {
  const text = entry.substitutionText ?? "";
  const note = entry.notesAll ?? "";
  const isShown = Option.isSome(SchoolProfile.stockPhrase(profile, text));
  const isRepeated = SchoolProfile.comparable(note) === SchoolProfile.comparable(text);

  return WrittenBeside.hasWords(entry, [isShown ? "" : text, isRepeated ? "" : note]);
};

/** A course's name by its entries' subject. */
const nameOf = (subject: Option.Option<string>) => Option.getOrElse(subject, () => "?");

const union = (lists: ReadonlyArray<ReadonlyArray<string>>) => Arr.dedupe(lists.flat()).toSorted();

/** An entry as the view of a class showed it, before the run knows which course it is of. */
interface Seen {
  readonly entry: TimetableEntry;
  readonly date: string;
  /** Its ISO week. */
  readonly week: string;
  readonly ids: ReadonlyArray<number>;
  readonly start: number;
  readonly end: number;
  readonly subject: Option.Option<string>;
  /** The classes it is taught to, its view's own included. */
  readonly taughtTo: ReadonlyArray<string>;
  readonly family: string;
  /** How its students come to it, as the profile says. Only an `Own` entry's family is split. */
  readonly kind: SchoolProfile.EntryKind;
  readonly teachers: ReadonlyArray<string>;
  /** The entry as each class view shows it, for one marked as an exam. */
  readonly copies: Arr.NonEmptyArray<TimetableEntry>;
}

/** One row of a class view, before rows of one course in one slot become one lesson. */
interface Row {
  readonly lesson: SchoolImport.ImportedLesson;
  readonly ids: ReadonlyArray<number>;
}

const byIds = Order.mapInput(Arr.makeOrder(Order.Number), (row: Row) => row.ids);

/**
 * Rows of one course at one start time as one lesson: every row's teachers and rooms, the latest
 * end, and the rows' status when they agree on it.
 */
const merge = (
  profile: SchoolProfile.SchoolProfile,
  rows: Arr.NonEmptyReadonlyArray<Row>,
): SchoolImport.ImportedLesson => {
  // By their WebUntis ids, so the order of reads can't choose the first.
  const [first, ...more] = Arr.sort(rows, byIds);
  const sorted = [first, ...more];
  const lessons = sorted.map((row) => row.lesson);

  if (lessons.length === 1) return first.lesson;

  const status = lessons.every((lesson) => lesson.status === first.lesson.status)
    ? first.lesson.status
    : "Changed";

  const changes = lessons.flatMap((lesson) => (lesson.change === undefined ? [] : [lesson.change]));

  const kind =
    changes.length === lessons.length && changes.every((change) => change.kind === changes[0]?.kind)
      ? (changes[0]?.kind ?? "Other")
      : "Other";

  // One phrase can show, so another row's different one counts as dropped. Other words are marked
  // on their own row.
  const phrases = changes.flatMap(({ text = "" }) =>
    Option.toArray(SchoolProfile.stockPhrase(profile, text)),
  );

  const isOther =
    lessons.some((lesson) => lesson.hasOtherText === true) || new Set(phrases).size > 1;

  return {
    ...first.lesson,
    end: Math.max(...lessons.map((lesson) => lesson.end)),
    teacherIds: union(lessons.map((lesson) => lesson.teacherIds)),
    roomIds: union(lessons.map((lesson) => lesson.roomIds)),
    status,
    change:
      status === "Regular"
        ? undefined
        : {
            kind,
            previousTeacherIds: union(changes.map((change) => change.previousTeacherIds)),
            previousRoomIds: union(changes.map((change) => change.previousRoomIds)),
            text: phrases[0],
          },
    ...(isOther ? { hasOtherText: true } : undefined),
  };
};

export const layer = Layer.effect(SchoolImport.Service)(
  Effect.gen(function* () {
    const client = yield* WebUntisClient;
    const failed = (reason: string) => () => SchoolImport.ImportFailed.make({ reason });

    const run = Effect.fn("NaiveImport.run")(function* (input: SchoolImport.ImportInput) {
      const { profile, today, nightly } = input;
      const school = profile.id;
      const previous = Option.getOrElse(input.previous, () => SchoolImport.empty);
      const years = yield* client.schoolyears.list.pipe(Effect.mapError(failed("school years")));
      const chosen = Plan.schoolYear(years, today, profile.calendar);

      if (Result.isFailure(chosen)) return yield* failed("the profile's calendar")();

      if (Option.isNone(chosen.success)) {
        return yield* failed(`no school year holds or follows ${CivilTime.format(today)}`)();
      }

      const { year, id: yearId, dates: yearDates, last } = chosen.success.value;
      const first = CivilTime.format(chosen.success.value.first);

      const yearRange = {
        start: CivilTime.format(yearDates.start),
        end: CivilTime.format(yearDates.end),
      };

      const weeks = weeksOf(chosen.success.value.first, last);

      // The calendar places the Halbjahre, and WebUntis's first and last school day bound them.
      const terms = SchoolYear.around(yearDates.start, profile.calendar).halves.map((half) => ({
        id: ImportIds.term(yearId, half.number),
        schoolYearId: yearId,
        name: half.name,
        start: CivilTime.format(later(half.dates.start, yearDates.start)),
        end: CivilTime.format(earlier(half.dates.end, yearDates.end)),
      }));

      const directory = (resourceType: "CLASS" | "TEACHER" | "ROOM" | "SUBJECT") =>
        client.timetable
          .getFilter({ resourceType, ...yearRange })
          .pipe(Effect.mapError(failed(`the ${resourceType} directory`)));

      const classes = (yield* directory("CLASS")).classes.map((each) => each.class);
      const teachers = (yield* directory("TEACHER")).teachers.map((each) => each.teacher);
      const rooms = (yield* directory("ROOM")).rooms.map((each) => each.room);
      const subjects = (yield* directory("SUBJECT")).subjects.map((each) => each.subject);

      const gradeLevelOf = (name: string) =>
        SchoolProfile.gradeLevelRead(profile, profile.classify(name));

      const plan = Plan.classes({
        profile,
        previous,
        directory: classes,
        schoolYear: yearId,
        today,
      });

      const classIds = plan.views;

      if (!Arr.isArrayNonEmpty(classIds))
        return yield* failed("the school has no classes to read")();

      const teacherIds = new Map(teachers.map(({ shortName, id }) => [shortName, id]));
      const roomIds = new Map(rooms.map(({ shortName, id }) => [shortName, id]));
      const subjectIds = new Map(subjects.map(({ shortName, id }) => [shortName, id]));
      const classNames = new Map(classes.map(({ id, shortName }) => [id, shortName]));
      const classIdsByName = new Map(classes.map(({ id, shortName }) => [shortName, id]));
      const teacherId = (id: number) => ImportIds.teacher(school, id);
      const roomId = (id: number) => ImportIds.room(school, id);
      const knownCourses = new Set(previous.courses.map(({ id }) => id));
      const offeredTerms = new Set<string>(previous.offerings.map(({ termId }) => termId));

      const before = CourseFiling.before(
        previous,
        terms.map(({ id }) => id),
      );

      const courses = new Map<string, typeof SchoolImport.ImportedCourse.Type>();
      const courseClasses = new Map<string, Set<number>>();
      const offerings = new Map<string, SchoolImport.ImportedOffering>();
      const slots = new Map<string, Arr.NonEmptyArray<Row>>();
      const links = new Map<string, Array<SchoolImport.ProviderRef>>();
      const covers: Array<SchoolImport.Coverage> = [];
      const readWhole = new Set<string>();
      const unattributed: Array<typeof SchoolImport.Unattributed.Type> = [];
      const diagnostics: Array<typeof SchoolImport.Diagnostic.Type> = [];

      const link = (id: string, ref: SchoolImport.ProviderRef) =>
        links.set(id, [...(links.get(id) ?? []), ref]);

      const termOf = (date: string) => terms.find((term) => term.start <= date && date <= term.end);

      // The classes an entry is taught to whose views a run reads, so which of their views answered
      // can't change where its course is read from or who it is offered to.
      const readOf = (taughtTo: ReadonlyArray<string>) =>
        taughtTo.flatMap((group) => {
          const classId = classIdsByName.get(group);
          const gradeLevel = gradeLevelOf(group);

          return classId === undefined || Option.isNone(gradeLevel)
            ? []
            : [{ group, classId, gradeLevel: gradeLevel.value }];
        });

      const idOf = (key: string) => ImportIds.course(school, yearId, key);

      /**
       * Names the course `id` and offers it, required where its classes join it, else as a choice
       * of its own. False for a subject the directory lacks, whose name could be anything, and for a
       * new course by day, unless it is an event or an outing, which may be today.
       */
      const nameCourse = (
        id: Course.Id,
        { date, subject, taughtTo, kind }: Pick<Seen, "date" | "subject" | "taughtTo" | "kind">,
      ) => {
        const subjectId = Option.isSome(subject) ? subjectIds.get(subject.value) : undefined;

        if (Option.isSome(subject) && subjectId === undefined) return false;

        const term = termOf(date);

        // A Kurswahl keeps only what its term offers, so an event never comes before the courses.
        const offers =
          nightly || (kind !== "Own" && term !== undefined && offeredTerms.has(term.id));

        if (!offers && !knownCourses.has(id)) return false;

        courses.set(id, {
          id,
          name: nameOf(subject),
          subjectId: subjectId === undefined ? undefined : ImportIds.subject(school, subjectId),
        });

        const read = readOf(taughtTo);

        courseClasses.set(
          id,
          new Set([...(courseClasses.get(id) ?? []), ...read.map((each) => each.classId)]),
        );

        if (offers && term !== undefined) {
          const offeringId = CourseOffering.idFor(id, term.id);

          // An offering can't name classes for one grade only, so a course of a class and a whole
          // grade is offered to every class of both grades.
          for (const { group, gradeLevel } of read) {
            const lasting = profile.classify(group)._tag === "Lasting";

            const offering = {
              id: offeringId,
              courseId: id,
              termId: term.id,
              gradeLevels: [gradeLevel],
              classIds: lasting ? [ImportIds.schoolClass(yearId, group)] : [],
            };

            offerings.set(
              offeringId,
              SchoolImport.widen(
                offerings.get(offeringId),
                kind === "Joined" ? offering : { ...offering, groupKey: SchoolImport.ownGroup(id) },
              ),
            );
          }
        }

        return true;
      };

      const unattributedEntry = (date: string, ids: ReadonlyArray<number>) => {
        unattributed.push({ date, ids });
        diagnostics.push({ code: "unattributed", detail: `${date} ${ids.join("+")}` });
      };

      const seen: Array<Seen> = [];

      // A Kopplung's entry is in the view of each of its classes, and one lesson of its course.
      const copies = new Map<string, Seen>();

      /**
       * Keeps the entry of `group`'s view until every week is read, since which course it is of
       * depends on the others, or says the read can't count as complete.
       */
      const observe = (
        week: string,
        day: TimetableEntryDay,
        group: string,
        entry: TimetableEntry,
      ): boolean => {
        const date = day.date.slice(0, 10);
        const ids = WebUntisEntry.ids(entry);
        const start = WebUntisEntry.timeOfDay(entry.duration.start);
        const end = WebUntisEntry.timeOfDay(entry.duration.end);

        if (Option.isNone(start) || Option.isNone(end)) {
          diagnostics.push({ code: "unreadable-time", detail: `${date} ${ids.join("+")}` });

          return false;
        }

        const [first, ...others] = WebUntisEntry.names(entry, "SUBJECT").current;
        const teachers = WebUntisEntry.names(entry, "TEACHER").planned;

        // An exam's entry may stand beside its lesson's under the same number, and in two parts.
        const part = PlanExams.isMarked(entry) ? `\n${start.value}-${end.value}` : "";

        // Several courses may write an exam in one entry, which is a lesson of each.
        for (const name of [first, ...(PlanExams.isMarked(entry) ? others : [])]) {
          const subject = Option.fromUndefinedOr(name);
          const ofFamily = CourseKey.familyOf(subject, entry, group);
          const copy = `${ofFamily.family}\n${date}\n${ids.join("+")}${part}`;

          const twin = copies.get(copy);

          if (twin !== undefined) {
            twin.copies.push(entry);

            continue;
          }

          const each: Seen = {
            entry,
            copies: [entry],
            date,
            week,
            ids,
            start: start.value,
            end: end.value,
            subject,
            ...ofFamily,
            teachers,
            kind: profile.entryKind({ subject, teachers }),
          };

          copies.set(copy, each);
          seen.push(each);
        }

        return true;
      };

      const marked: Array<PlanExams.Row & Seen> = [];

      /** Adds the row of an entry `seen` holds to the lesson of each course of `into` in its slot. */
      const addRow = (each: Seen, into: ReadonlyArray<Course.Id>) => {
        const { entry, date, ids, start, end } = each;

        if (into.length === 0) return unattributedEntry(date, ids);

        if (PlanExams.isMarked(entry) && Option.isSome(each.subject)) {
          marked.push({ ...each, entries: each.copies, courses: into });
        }

        const teacherNames = WebUntisEntry.names(entry, "TEACHER");
        const roomNames = WebUntisEntry.names(entry, "ROOM");
        const status = WebUntisEntry.status(entry);

        const lesson: Omit<SchoolImport.ImportedLesson, "id" | "courseId"> = {
          date,
          start,
          end,
          teacherIds: idsFor(teacherNames.current, teacherIds, teacherId),
          roomIds: idsFor(roomNames.current, roomIds, roomId),
          status,
          change:
            status === "Regular"
              ? undefined
              : {
                  ...changeOf(profile, entry, status),
                  previousTeacherIds: idsFor(teacherNames.removed, teacherIds, teacherId),
                  previousRoomIds: idsFor(roomNames.removed, roomIds, roomId),
                },
          ...(status !== "Regular" && hasOtherText(profile, entry)
            ? { hasOtherText: true }
            : undefined),
        };

        for (const courseId of into) {
          const id = ImportIds.lesson(school, courseId, date, start);
          const row: Row = { ids, lesson: { id, courseId, ...lesson } };
          const slot = slots.get(id);

          if (slot === undefined) slots.set(id, [row]);
          else slot.push(row);

          link(id, SchoolImport.ProviderRef.cases.Entry.make({ date, ids }));
        }
      };

      for (const week of weeks) {
        const range = { start: week.start, end: week.end };

        const results = yield* client.timetable
          .getEntriesForResources({ resourceType: "CLASS", resources: classIds, ...range })
          .pipe(Effect.mapError(failed("class timetables")));

        // A read is complete when WebUntis answered with no error, showed every weekday of the
        // range for the class asked for, under the name the directory gives it, and every entry
        // was read. Only then may its days replace stored lessons.
        const unread: Array<number> = [];
        const answered: Array<ReadonlySet<string>> = [];

        for (const { resource, result } of results) {
          const days = Result.isSuccess(result) ? result.success.days : [];

          const named = days.filter(
            (day) =>
              day.resourceType === "CLASS" &&
              day.resource.id === resource &&
              day.resource.shortName === classNames.get(resource) &&
              week.start <= day.date.slice(0, 10) &&
              day.date.slice(0, 10) <= week.end,
          );

          const added = named.flatMap((day) =>
            // Outside the grid stands what has no lesson's time, which an exam may be too.
            [...day.gridEntries, ...day.dayEntries.filter(PlanExams.isMarked)].map((entry) =>
              observe(week.week, day, day.resource.shortName, entry),
            ),
          );

          answered.push(new Set(named.map((day) => day.date.slice(0, 10))));

          if (
            Result.isFailure(result) ||
            result.success.errors.length > 0 ||
            named.length !== days.length ||
            !days.every(WebUntisEntry.shown) ||
            !week.weekdays.every((day) => named.some((each) => each.date.startsWith(day))) ||
            added.includes(false)
          ) {
            unread.push(resource);
          } else if (week.weekdays.length === 5) {
            readWhole.add(`${resource} ${week.week}`);
          }
        }

        diagnostics.push(
          ...unread.map((resource) => ({
            code: "read-failed",
            detail: `CLASS ${resource} ${range.start}`,
          })),
        );

        // Only the days every class answered, so a weekend no view showed deletes nothing, and
        // none while a class the directory dropped lately may hold lessons the run can't read.
        if (unread.length === 0 && !plan.held) {
          covers.push(
            ...runsOf(week.days, (day) => answered.every((each) => each.has(day))).map((run) => ({
              rows: "lessons" as const,
              ...run,
            })),
          );
        }
      }

      // Who teaches each family, by the lessons that are no exam. The filings hold the nights before: before
      // holidays, an exam may be the only lesson its group has left in the window.
      const taughtBy = Map.groupBy(
        [
          ...before.filings.flatMap(({ family, group }) =>
            CourseKey.teachersOf(family, group).map((teacher) => ({ family, teacher })),
          ),
          ...seen.flatMap(({ entry, family, teachers }) =>
            PlanExams.isMarked(entry) ? [] : teachers.map((teacher) => ({ family, teacher })),
          ),
        ],
        ({ family }) => family,
      );

      /** Whether it is an exam's under the name of somebody who doesn't teach the course, while others do. */
      const isSupervised = ({ entry, family, teachers }: Seen) =>
        PlanExams.isMarked(entry) &&
        taughtBy.get(family)?.some(({ teacher }) => teachers.includes(teacher)) === false;

      /** An entry of a course of its own, as `CourseFiling` reads it. */
      const rowOf = (each: Seen): CourseFiling.Row => ({
        term: termOf(each.date)?.id,
        family: each.family,
        subject: nameOf(each.subject),
        classes: readOf(each.taughtTo).map(({ classId }) => classId),
        teachers: each.teachers,
        date: each.date,
        start: each.start,
        week: each.week,
        // As a substitute's, whose group no filing keeps.
        status: isSupervised(each) ? "Changed" : WebUntisEntry.status(each.entry),
        ids: each.ids,
      });

      // Which course a group's lessons go to shows only across the whole window.
      const filed = CourseFiling.file({
        rows: seen.flatMap((each) => (each.kind === "Own" ? [rowOf(each)] : [])),
        before,
        nightly,
        idOf,
      });

      /** The courses of an entry that is no outing: of its group, or the one its classes join. */
      const coursesOf = (each: Seen): Arr.NonEmptyReadonlyArray<Course.Id> =>
        each.kind === "Own" ? filed.of(rowOf(each)) : [idOf(each.family)];

      // The lessons of courses with a subject, by term, among which an outing finds its course. A
      // course of one day takes no outing.
      const taught = Arr.groupBy(
        seen.flatMap((each) => {
          const [key] = coursesOf(each);
          const ofDay = CourseKey.onceKey(CourseKey.group(each.family, each.teachers), each.date);

          return each.kind !== "Outing" &&
            Option.exists(each.subject, (name) => subjectIds.has(name)) &&
            key !== idOf(ofDay)
            ? [{ ...each, key }]
            : [];
        }),
        ({ date }) => termOf(date)?.id ?? "",
      );

      /**
       * An outing is a lesson of its teacher's course when the import can tell which one, and stays
       * where a run filed it once that course's own lessons have left the window. Either course has
       * its name and offers from its own lessons.
       */
      const coursesOfOuting = (outing: Seen): ReadonlyArray<Course.Id> => {
        const term = termOf(outing.date)?.id;

        const own = Option.match(CourseKey.outingCourse(outing, taught[term ?? ""] ?? []), {
          onNone: () => before.ofEntry(outing.date, outing.ids).map(({ courseId }) => courseId),
          onSome: (course) => filed.along(course, term),
        });

        if (own.length > 0) return own.filter((id) => courses.has(id) || knownCourses.has(id));

        const apart = idOf(CourseKey.group(outing.family, outing.teachers));

        return nameCourse(apart, outing) ? [apart] : [];
      };

      for (const each of seen) {
        if (each.kind === "Outing") continue;

        addRow(
          each,
          coursesOf(each).filter((id) => nameCourse(id, each)),
        );
      }

      // After the lessons, which name the courses an outing goes to.
      for (const each of seen) {
        if (each.kind === "Outing") addRow(each, coursesOfOuting(each));
      }

      const lessons = [...slots.values()].map((rows) => merge(profile, rows));

      // A supervisor's name would show the exam to the wrong group, so then there is none. An entry of
      // several courses names the teacher of one.
      const known = new Set(marked.flatMap((each) => (isSupervised(each) ? [] : [each.entry])));

      const written = marked.filter(({ entry }) => known.has(entry));

      // An exam is as sure as the lessons of its day, so one with an entry of no known course deletes none.
      const isSure = (day: string) =>
        SchoolImport.deletes({ covers, unattributed }, "lessons", day);

      if (!profile.readsExams) {
        covers.push(
          ...weeks.flatMap(({ days }) =>
            runsOf(days, isSure).map((run) => ({ rows: "exams" as const, ...run })),
          ),
        );
      }

      const holidays = yield* Effect.option(client.app.getData);

      const closures = Option.match(holidays, {
        onNone: () => {
          diagnostics.push({ code: "read-failed", detail: "app data" });

          return [];
        },
        onSome: (data) => {
          // The holidays answer for WebUntis's current school year, which in the summer may not
          // be the one the window is in.
          if (data.currentSchoolYear?.id === year.id) {
            covers.push({ rows: "closures", ...yearRange });
          }

          return data.holidays.map((holiday) => {
            const id = ImportIds.closure(school, holiday.id);

            link(id, SchoolImport.ProviderRef.cases.Holiday.make({ id: holiday.id }));

            return {
              id,
              name: holiday.name,
              start: holiday.start.slice(0, 10),
              end: holiday.end.slice(0, 10),
            };
          });
        },
      });

      const examList = profile.readsExams
        ? yield* Effect.option(client.exams.list({ start: first, end: CivilTime.format(last) }))
        : Option.none();

      const exams = Option.match(examList, {
        onNone: () => {
          if (profile.readsExams) {
            diagnostics.push({ code: "read-failed", detail: "exams" });

            return [];
          }

          return PlanExams.of(school, written).map(({ exam, entries }) => {
            for (const { date, ids } of entries) {
              link(exam.id, SchoolImport.ProviderRef.cases.Entry.make({ date, ids }));
            }

            return exam;
          });
        },
        onSome: (list) => {
          // Each exam's courses, the one with its own row first. Another course's row is named after
          // both (`${id}-${courseId}`), and sorts behind it.
          const examCourses = Map.groupBy(
            Arr.sort(previous.exams, SchoolImport.idOrder),
            ({ id, courseId }) => id.replace(`-${courseId}`, ""),
          );

          let unread = false;

          const read = list.exams.flatMap((exam) => {
            const id = ImportIds.listedExam(exam.examId);
            const start = WebUntisEntry.timeOfDay(exam.examStart);
            const end = WebUntisEntry.timeOfDay(exam.examEnd);

            if (Option.isNone(start) || Option.isNone(end)) {
              unread = true;

              return [];
            }

            // An exam lists every class of its course, and the teachers of its group.
            const classNamesOfExam = exam.classes.map(({ shortName }) => shortName);
            const date = exam.examStart.slice(0, 10);

            // No lesson of the plan, so a cancelled one beside it makes it no other group's.
            const found = filed.of({
              term: termOf(date)?.id,
              family: CourseKey.family(
                exam.subject.shortName,
                classNamesOfExam.length === 0 ? ["?"] : classNamesOfExam,
              ),
              subject: exam.subject.shortName,
              classes: readOf(classNamesOfExam).map(({ classId }) => classId),
              teachers: exam.teachers.map(({ shortName }) => shortName),
              date,
              start: start.value,
              week: "",
              status: "Added",
              ids: [],
            });

            const there = found.filter((course) => courses.has(course) || knownCourses.has(course));
            const had = (examCourses.get(id) ?? []).map(({ courseId }) => courseId);

            // It stays in the courses it had while its teacher's own course isn't there.
            const kept = there.includes(found[0]) ? there : Arr.dedupe([...had, ...there]);
            const filedUnder = Arr.isReadonlyArrayNonEmpty(kept) ? kept : found;

            // WebUntis pads some names, such as "Lernkontrolle ".
            const kind = exam.examType.longName.trim();

            // The course that had the exam first keeps its row.
            const [first, ...more] = Arr.sortWith(
              filedUnder,
              (course) => course !== had[0],
              Order.Boolean,
            );

            return [
              ...(first === undefined ? [] : [{ id, courseId: first }]),
              ...more.map((courseId) => ({ id: `${id}-${courseId}`, courseId })),
            ].map((of) => {
              link(of.id, SchoolImport.ProviderRef.cases.Exam.make({ id: exam.examId }));

              const row = { ...of, date, start: start.value, end: end.value };

              return kind === "" ? row : { ...row, kind };
            });
          });

          // An exam whose time didn't read would otherwise be deleted with nothing in its place.
          if (!unread) {
            covers.push({ rows: "exams", start: first, end: CivilTime.format(last) });
          }

          return read;
        },
      });

      const lastingClasses = classes.flatMap(({ id, shortName }) => {
        const classification = profile.classify(shortName);

        return classification._tag === "Lasting" && Option.isSome(gradeLevelOf(shortName))
          ? [{ webUntisId: id, shortName, gradeLevel: classification.gradeLevel }]
          : [];
      });

      const resource = (type: "CLASS" | "TEACHER" | "ROOM" | "SUBJECT", id: number) =>
        SchoolImport.ProviderRef.cases.Resource.make({ type, id });

      return {
        schoolYears: [
          {
            id: yearId,
            name: year.name,
            start: yearRange.start,
            end: yearRange.end,
          },
        ],
        terms,
        subjects: subjects.map(({ id, shortName, longName }) => ({
          id: ImportIds.subject(school, id),
          name: longName,
          shortName,
        })),
        classes: lastingClasses.map(({ shortName, gradeLevel }) => ({
          id: ImportIds.schoolClass(yearId, shortName),
          schoolYearId: yearId,
          name: shortName,
          gradeLevel,
        })),
        courses: [...courses.values()],
        offerings: [...offerings.values()],
        lessons,
        closures,
        exams,
        teachers: teachers.map(({ id, shortName, longName }) => {
          const teacher = { id: teacherId(id), shortName };
          const displayName = longName.trim();

          // A long name that repeats the short one says nothing more.
          return displayName === "" || displayName === shortName
            ? teacher
            : { ...teacher, displayName };
        }),
        rooms: rooms.map(({ id, shortName }) => ({ id: roomId(id), name: shortName })),
        weeks: weeks.map(({ week }) =>
          Option.match(profile.weekLabel(week), {
            onNone: () => ({ week }),
            onSome: (label) => ({ week, label }),
          }),
        ),
        links: [
          ...[...links].map(([id, refs]) => ({ id, refs })),
          ...[...courseClasses].map(([id, ids]) => ({
            id,
            refs: [...ids].toSorted((a, b) => a - b).map((each) => resource("CLASS", each)),
          })),
          ...lastingClasses.map(({ webUntisId, shortName }) => ({
            id: ImportIds.schoolClass(yearId, shortName),
            refs: [resource("CLASS", webUntisId)],
          })),
          ...subjects.map(({ id }) => ({
            id: ImportIds.subject(school, id),
            refs: [resource("SUBJECT", id)],
          })),
          ...teachers.map(({ id }) => ({ id: teacherId(id), refs: [resource("TEACHER", id)] })),
          ...rooms.map(({ id }) => ({ id: roomId(id), refs: [resource("ROOM", id)] })),
        ],
        unlisted: plan.unlisted,
        filings: filed.filings,
        covers,
        unattributed,
        diagnostics,
        supervisedExams: marked.length - written.length,
        writtenBeside: WrittenBeside.count(
          // An exam's entry of several courses is one entry.
          Arr.dedupeWith(seen, (a, b) => a.entry === b.entry).map(({ entry, week, taughtTo }) => ({
            entry,
            week,
            classIds: readOf(taughtTo).flatMap(({ classId }) =>
              readWhole.has(`${classId} ${week}`) ? [classId] : [],
            ),
          })),
        ),
      } satisfies SchoolImport.ImportResult;
    });

    return SchoolImport.Service.of({ run });
  }),
);

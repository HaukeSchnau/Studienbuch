/**
 * Which course a teacher group's lessons go to, remembered from night to night. A published course
 * keeps its lessons for its Halbjahr, because students chose it and nothing moves their choice: a
 * group that appears beside it or takes over from another never leaves it empty (ADR 0055).
 */
import { type Course, CourseOffering, type Term } from "@stu/core";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { CourseKey } from "./CourseKey.ts";
import type { SchoolImport } from "./SchoolImport.ts";

export * as CourseFiling from "./CourseFiling.ts";

type Filing = SchoolImport.Filing;

/** An entry of a course its students choose, as a class view shows it. */
export interface Row extends CourseKey.Meeting {
  /** The Halbjahr its date is in, `undefined` outside both. */
  readonly term: Term.Id | undefined;
  readonly subject: string;
  /** The WebUntis ids of the classes it is taught to whose views a run reads. */
  readonly classes: ReadonlyArray<number>;
  /** Its ISO week, such as `2026-W45`. */
  readonly week: string;
  readonly ids: ReadonlyArray<number>;
}

const entryKey = (date: string, id: number) => `${date} ${id}`;

const slotKey = (date: string, start: number) => `${date} ${start}`;

/** What the last run left of the school year with the Halbjahre `terms`, as filing reads it. */
export const before = (previous: SchoolImport.ImportResult, terms: ReadonlyArray<Term.Id>) => {
  const known = new Set(previous.courses.map(({ id }) => id));
  const offered = new Set<string>(previous.offerings.map(({ id }) => id));
  const refs = new Map(previous.links.map((link) => [link.id, link.refs]));

  // Of the courses with a subject. An event or an outing on its own is no group's course.
  const courses = new Map(
    previous.courses.flatMap(({ id, name, subjectId }) => {
      const classes = (refs.get(id) ?? []).flatMap((ref) =>
        ref._tag === "Resource" && ref.type === "CLASS" ? [ref.id] : [],
      );

      return subjectId === undefined
        ? []
        : [[id, { courseId: id, subject: name, classes: new Set(classes) }] as const];
    }),
  );

  const lessons = previous.lessons.flatMap((lesson) => {
    const course = courses.get(lesson.courseId);

    return course === undefined ? [] : [{ lesson, course }];
  });

  const byEntry = new Map<string, Array<(typeof lessons)[number]["course"]>>();

  for (const { lesson, course } of lessons) {
    for (const ref of refs.get(lesson.id) ?? []) {
      for (const id of ref._tag === "Entry" ? ref.ids : []) {
        const key = entryKey(lesson.date, id);

        byEntry.set(key, [...(byEntry.get(key) ?? []), course]);
      }
    }
  }

  const bySlot = Arr.groupBy(lessons, ({ lesson }) => slotKey(lesson.date, lesson.start));

  return {
    filings: previous.filings.filter(({ termId }) => terms.includes(termId)),
    /**
     * The courses an entry was filed under, by any of its numbers: a double lesson has two. With
     * their subject and classes, as `inSlot`'s.
     */
    ofEntry: (date: string, ids: ReadonlyArray<number>) =>
      Arr.dedupe(ids.flatMap((id) => byEntry.get(entryKey(date, id)) ?? [])),
    /** The courses with a lesson in a slot, with their subject and classes. */
    inSlot: (date: string, start: number) =>
      (bySlot[slotKey(date, start)] ?? []).map(({ course }) => course),
    known: (course: Course.Id) => known.has(course),
    offered: (course: Course.Id, term: Term.Id) => offered.has(CourseOffering.idFor(course, term)),
  };
};

export type Before = ReturnType<typeof before>;

/**
 * Two groups of a course meet at once in this many weeks before each gets a course of its own. One
 * odd slot is no second group, and a course of A or B weeks meets only twice in the window.
 */
const weeksOfASplit = 2;

const slotOf = (row: Row) => slotKey(row.date, row.start);

const groupOf = (row: Row) => CourseKey.group(row.family, row.teachers);

const sorted = <A extends string>(values: ReadonlyArray<A>) =>
  Arr.sort(Arr.dedupe(values), Order.String);

const byGroup: Order.Order<Filing> = Order.combine(
  Order.mapInput(Order.String, (filing: Filing) => filing.termId),
  Order.mapInput(Order.String, (filing: Filing) => filing.group),
);

/** The weeks in which two of the rows' groups meet at once as planned. */
const weeksAtOnce = (rows: ReadonlyArray<Row>) =>
  new Set(
    Object.values(
      Arr.groupBy(
        rows.filter((row) => row.status === "Regular"),
        slotOf,
      ),
    ).flatMap((slot) => (new Set(slot.map(groupOf)).size > 1 ? [slot[0].week] : [])),
  ).size;

/** The courses a lesson goes to: its own, then the older ones that show it too. */
type Courses = Arr.NonEmptyReadonlyArray<Course.Id>;

/** Which courses each entry's lessons go to. */
export interface Filed {
  readonly filings: ReadonlyArray<Filing>;
  readonly of: (row: Row) => Courses;
  /** Where another lesson of `course` goes, such as its outing. */
  readonly along: (course: Course.Id, term: Term.Id | undefined) => Courses;
}

/**
 * Files the groups of `rows`, a run's window. Only the `nightly` run files a group it doesn't know.
 * A daytime run leaves the filings as they are and finds a new group's course as the night would.
 */
export const file = (input: {
  readonly rows: ReadonlyArray<Row>;
  readonly before: Before;
  readonly nightly: boolean;
  readonly idOf: (key: string) => Course.Id;
}): Filed => {
  const { rows, before, nightly, idOf } = input;
  const once = CourseKey.once(rows);
  const isOnce = (row: Row) => once.has(CourseKey.onceKey(groupOf(row), row.date));

  /** One Halbjahr's `filings`, and where its rows go by them. `earlier` are the Halbjahre before. */
  const termOf = (
    ofTerm: ReadonlyArray<Row>,
    filings: ReadonlyArray<Filing>,
    earlier: ReadonlyArray<Filing>,
  ) => {
    const byName = new Map(filings.map((filing) => [filing.group, filing]));
    const owned = new Set(filings.map(({ courseId }) => courseId));
    const shown = new Set(filings.flatMap(({ also }) => also));
    const held = new Map<string, Set<Course.Id>>();
    const last = new Map<Course.Id, string>();

    const filingOf = (row: Row) =>
      row.teachers.length === 0 ? undefined : byName.get(groupOf(row));

    const coursesOf = ({ courseId, also }: Filing): Courses => [courseId, ...also];

    for (const row of ofTerm) {
      const filing = filingOf(row);

      for (const course of filing === undefined ? [] : coursesOf(filing)) {
        held.set(slotOf(row), (held.get(slotOf(row)) ?? new Set()).add(course));

        if ((last.get(course) ?? "") < row.date) last.set(course, row.date);
      }
    }

    const along = (course: Course.Id): Courses => {
      const filing = filings.find(({ courseId }) => courseId === course);

      return filing === undefined ? [course] : coursesOf(filing);
    };

    /** Whether nothing in the row's slot goes to the course any more. */
    const isLost = (row: Row, course: Course.Id) => held.get(slotOf(row))?.has(course) !== true;

    /** The courses of the row's subject that had this entry and lost its slot. */
    const lostEntry = (row: Row) =>
      before
        .ofEntry(row.date, row.ids)
        .flatMap(({ courseId, subject }) =>
          subject === row.subject && isLost(row, courseId) ? [courseId] : [],
        );

    /**
     * The same by the slot, for a new plan with new numbers: courses of the row's subject and one
     * of its classes. One of other classes has to have ended, or a lesson moved into its old slot
     * would join it.
     */
    const lostSlot = (row: Row) =>
      before.inSlot(row.date, row.start).flatMap(({ courseId, subject, classes }) => {
        const own = filings.filter((filing) => filing.courseId === courseId);

        return subject === row.subject &&
          row.classes.some((each) => classes.has(each)) &&
          isLost(row, courseId) &&
          (own.length === 0 ||
            own.some(({ family }) => family === row.family) ||
            (last.get(courseId) ?? "") < row.date)
          ? [courseId]
          : [];
      });

    /** Whether the course has a group to take over, and doesn't only show other groups' lessons. */
    const hasGroup = (course: Course.Id) => owned.has(course) || !shown.has(course);

    /**
     * Where the lessons of a group no filing names go, from its rows: on from the group whose
     * lessons it took, else as in the Halbjahr before, else with its family. `undefined` when the
     * Halbjahr has no course of the family yet.
     */
    const place = (ofGroup: Arr.NonEmptyReadonlyArray<Row>): Courses | undefined => {
      const [{ family }] = ofGroup;
      const group = groupOf(ofGroup[0]);

      const followed = sorted(
        ofGroup.flatMap((row) => {
          const byNumber = lostEntry(row).filter(hasGroup);

          return byNumber.length > 0 ? byNumber : lostSlot(row).filter(hasGroup);
        }),
      );

      const [only, ...others] = followed;

      if (only !== undefined) {
        // It could follow any of several, so each of them shows it.
        return others.length === 0 ? along(only) : [idOf(group), ...followed.flatMap(along)];
      }

      const past = earlier.findLast((filing) => filing.group === group);

      // The course its students took last Halbjahr, unless other groups may have been in it.
      if (past !== undefined && past.courseId !== idOf(family)) return along(past.courseId);

      const siblings = filings.filter((filing) => filing.family === family);
      const [sibling] = siblings;

      if (sibling === undefined) return undefined;

      // Beside the family's one course both show. Of a family that is split, another group is
      // another course, which the family's old course shows too.
      return siblings.every(({ courseId }) => courseId === sibling.courseId)
        ? coursesOf(sibling)
        : [idOf(group), ...siblings.flatMap(({ also }) => also)];
    };

    return { filings, filingOf, coursesOf, along, lostEntry, place };
  };

  /**
   * The groups of a family that no checkpoint has filings of, as an import before them left it:
   * each in the course of its own that the Halbjahr offers, else in the family's. A family's
   * course that is offered may be chosen, so it goes on with every group.
   */
  const adopted = (term: Term.Id, ofTerm: ReadonlyArray<Row>): ReadonlyArray<Filing> =>
    Object.entries(Arr.groupBy(ofTerm, ({ family }) => family)).flatMap(([family, ofFamily]) => {
      if (before.filings.some((filing) => filing.family === family)) return [];

      const whole = idOf(family);
      const also = before.offered(whole, term) ? [whole] : [];
      const groups = sorted(ofFamily.map(groupOf));
      const own = groups.filter((group) => before.offered(idOf(group), term));

      return own.length > 0
        ? own.map((group) => ({ termId: term, family, group, courseId: idOf(group), also }))
        : also.flatMap((courseId) =>
            groups.map((group) => ({ termId: term, family, group, courseId, also: [] })),
          );
    });

  /** Gives each group of a course its own once two of them met at once in enough weeks. */
  const split = (filings: ReadonlyArray<Filing>, planned: ReadonlyArray<Row>) => {
    const courseOf = new Map(filings.map(({ group, courseId }) => [group, courseId]));
    const taken = new Set(filings.flatMap(({ courseId, also }) => [courseId, ...also]));

    const apart = new Set(
      [...courseOf.values()].filter(
        (course) =>
          weeksAtOnce(planned.filter((row) => courseOf.get(groupOf(row)) === course)) >=
          weeksOfASplit,
      ),
    );

    // The course may be named after one of its groups, which then needs another id.
    const unused = (key: string): Course.Id => {
      const id = idOf(key);

      if (taken.has(id)) return unused(`${key}+`);

      taken.add(id);

      return id;
    };

    return Arr.sort(filings, byGroup).map((filing) =>
      apart.has(filing.courseId)
        ? {
            ...filing,
            courseId: unused(filing.group),
            also: sorted([...filing.also, filing.courseId]),
          }
        : filing,
    );
  };

  // A substitute's or an added row says nothing about a group, nor does one without a teacher.
  const isPlanned = (row: Row) =>
    (row.status === "Regular" || row.status === "Cancelled") &&
    row.teachers.length > 0 &&
    !isOnce(row);

  /** The Halbjahr's filings after a night: the stored ones, and one for each new group. */
  const night = (
    term: Term.Id,
    ofTerm: ReadonlyArray<Row>,
    stored: ReadonlyArray<Filing>,
    earlier: ReadonlyArray<Filing>,
  ) => {
    // Every new group is filed against the same filings, so their order decides nothing.
    const known = termOf(ofTerm, stored, earlier);
    const planned = ofTerm.filter(isPlanned);
    const fresh = planned.filter((row) => known.filingOf(row) === undefined);

    const found = Object.entries(Arr.groupBy(fresh, groupOf)).map(([group, ofGroup]): Filing => {
      const [{ family }] = ofGroup;
      const apart = weeksAtOnce(planned.filter((row) => row.family === family)) > 0;

      // Nobody can have chosen a course of a new family, so the first meeting at once decides.
      const [courseId, ...also] = known.place(ofGroup) ?? [idOf(apart ? group : family)];

      return {
        termId: term,
        family,
        group,
        courseId,
        also: sorted(also.filter((each) => each !== courseId)),
      };
    });

    return split([...stored, ...found], planned);
  };

  const terms = sorted([
    ...before.filings.map(({ termId }) => termId),
    ...rows.flatMap(({ term }) => term ?? []),
  ]);

  const filed = new Map<Term.Id, ReturnType<typeof termOf>>();
  const all: Array<Filing> = [];

  for (const term of terms) {
    const ofTerm = rows.filter((row) => row.term === term);
    const earlier = [...all];

    const stored = [
      ...before.filings.filter(({ termId }) => termId === term),
      ...adopted(term, ofTerm.filter(isPlanned)),
    ];

    const filings = nightly ? night(term, ofTerm, stored, earlier) : stored;

    filed.set(term, termOf(ofTerm, filings, earlier));
    all.push(...filings);
  }

  const cancelled = new Set(
    rows.flatMap((row) => (row.status === "Cancelled" ? [`${row.family} ${slotOf(row)}`] : [])),
  );

  const of = (row: Row): Courses => {
    const known = row.term === undefined ? undefined : filed.get(row.term);

    if (known === undefined) return [idOf(row.family)];

    const filing = known.filingOf(row);

    // Another group's teacher may give a course one lesson, which keeps its entry's number.
    if (filing !== undefined) {
      const courses: Courses = [
        filing.courseId,
        ...filing.also,
        ...known.lostEntry(row).flatMap(known.along),
      ];

      return Arr.dedupe(courses);
    }

    const ofDay = idOf(CourseKey.onceKey(groupOf(row), row.date));

    // Another group in a cancelled lesson's slot has a course of that day, which a night makes. By
    // day its entry stays out, rather than undo the cancellation of the course beside it.
    const isBeside =
      isOnce(row) ||
      (!nightly && row.status === "Regular" && cancelled.has(`${row.family} ${slotOf(row)}`));

    if (isBeside || before.known(ofDay)) return [ofDay];

    const placed: Courses = known.place([row]) ?? [idOf(row.family)];

    return Arr.dedupe(placed);
  };

  return {
    filings: nightly ? Arr.sort(all, byGroup) : before.filings,
    of,
    along: (course, term) =>
      (term === undefined ? undefined : filed.get(term)?.along(course)) ?? [course],
  };
};

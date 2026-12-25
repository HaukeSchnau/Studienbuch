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

export const entryKey = (date: string, ids: ReadonlyArray<number>) => `${date} ${ids.join("+")}`;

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

  const entries = new Map<string, Array<Course.Id>>();

  for (const { lesson } of lessons) {
    for (const ref of refs.get(lesson.id) ?? []) {
      if (ref._tag !== "Entry") continue;

      const key = entryKey(ref.date, ref.ids);

      entries.set(key, [...(entries.get(key) ?? []), lesson.courseId]);
    }
  }

  const bySlot = Arr.groupBy(lessons, ({ lesson }) => slotKey(lesson.date, lesson.start));

  return {
    filings: previous.filings.filter(({ termId }) => terms.includes(termId)),
    /** The courses an entry was filed under, by {@link entryKey}. */
    entries,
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

/** One Halbjahr's filings, and the questions both kinds of run ask them. */
const termOf = (
  term: Term.Id,
  rows: ReadonlyArray<Row>,
  before: Before,
  filings: ReadonlyArray<Filing>,
) => {
  const byName = new Map(filings.map((filing) => [filing.group, filing]));
  const named = new Set(filings.flatMap(({ courseId, also }) => [courseId, ...also]));
  const owned = new Set(filings.map(({ courseId }) => courseId));
  const held = new Map<string, Set<Course.Id>>();
  const last = new Map<Course.Id, string>();

  for (const row of rows) {
    const filing = byName.get(groupOf(row));

    for (const course of filing === undefined ? [] : [filing.courseId, ...filing.also]) {
      held.set(slotOf(row), (held.get(slotOf(row)) ?? new Set()).add(course));

      if ((last.get(course) ?? "") < row.date) last.set(course, row.date);
    }
  }

  /** The courses `course`'s lessons go to: itself, and the older ones that show it too. */
  const along = (course: Course.Id) => [
    course,
    ...(filings.find(({ courseId }) => courseId === course)?.also ?? []),
  ];

  /**
   * Whether the course has lost the row's slot: no row there goes to it any more. A course of other
   * classes has to have ended, or a lesson moved into its old slot would join it.
   */
  const hasLost = (row: Row) => (course: Course.Id) => {
    const own = filings.filter(({ courseId }) => courseId === course);

    return (
      held.get(slotOf(row))?.has(course) !== true &&
      (own.length === 0 ||
        own.some(({ family }) => family === row.family) ||
        (last.get(course) ?? "") < row.date)
    );
  };

  /** Whether the course has a group to take over, and doesn't only show other groups' lessons. */
  const hasGroup = (course: Course.Id) => owned.has(course) || !named.has(course);

  /** The courses that had this very entry and lost it, as WebUntis keeps an entry's number. */
  const numbered = (row: Row) =>
    (before.entries.get(entryKey(row.date, row.ids)) ?? []).filter(hasLost(row));

  /**
   * The courses whose group the row may take over from: those that lost this entry, or after a new
   * plan with new numbers, those of its subject and one of its classes that lost its slot.
   */
  const followed = (row: Row): ReadonlyArray<Course.Id> => {
    const byNumber = numbered(row).filter(hasGroup);

    if (byNumber.length > 0) return byNumber;

    return before
      .inSlot(row.date, row.start)
      .flatMap(({ courseId, subject, classes }) =>
        subject === row.subject && row.classes.some((each) => classes.has(each)) ? [courseId] : [],
      )
      .filter((course) => hasGroup(course) && hasLost(row)(course));
  };

  return {
    term,
    filings,
    of: (group: string) => byName.get(group),
    ofFamily: (family: string) => filings.filter((filing) => filing.family === family),
    along,
    numbered,
    followed,
  };
};

type TermFilings = ReturnType<typeof termOf>;

/** Which courses each entry's lessons go to, the first its own. */
export interface Filed {
  readonly filings: ReadonlyArray<Filing>;
  readonly of: (row: Row) => Arr.NonEmptyReadonlyArray<Course.Id>;
}

/**
 * Files the groups of `rows`, a run's window. Only the `nightly` run files a group it doesn't know.
 * A daytime run leaves the filings as they are, and `of` finds a new group's course by its slot.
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

  /** Whether the filing's course holds more than its group, so that a new one may be in it. */
  const isWide = ({ courseId, group }: Filing) => courseId !== idOf(group);

  /**
   * Groups of a checkpoint without filings: each under the course of its own a run gave it, else
   * the family's. A family's course that was offered may be chosen, so it goes on with every group.
   */
  const adopted = (term: Term.Id, family: string, groups: ReadonlyArray<string>) => {
    const whole = idOf(family);
    const also = before.offered(whole, term) ? [whole] : [];
    const split = groups.some((group) => before.known(idOf(group)));

    return groups.flatMap((group): ReadonlyArray<Filing> => {
      if (before.known(idOf(group))) {
        return [{ termId: term, family, group, courseId: idOf(group), also }];
      }

      return split || also.length === 0
        ? []
        : [{ termId: term, family, group, courseId: whole, also: [] }];
    });
  };

  /** The filing of a group no filing of the Halbjahr names, from its planned rows. */
  const filingOf = (
    known: TermFilings,
    group: string,
    ofGroup: Arr.NonEmptyReadonlyArray<Row>,
    ofFamily: ReadonlyArray<Row>,
  ): Filing => {
    const { term } = known;
    const [{ family }] = ofGroup;
    const own = idOf(group);

    const under = (courseId: Course.Id, also: ReadonlyArray<Course.Id> = []): Filing => ({
      termId: term,
      family,
      group,
      courseId,
      also: sorted(also.filter((each) => each !== courseId)),
    });

    const possible = sorted(ofGroup.flatMap(known.followed));
    const [only, ...others] = possible;

    // It takes over from the one group that lost its slots, with all its lessons went to.
    if (only !== undefined && others.length === 0) return under(only, known.along(only));

    // It could follow any of these, so each of them shows it.
    if (only !== undefined) return under(own, possible.flatMap(known.along));

    const whole = idOf(family);

    const earlier = before.filings.findLast(
      (filing) => filing.group === group && filing.termId < term,
    );

    // The course its students took last Halbjahr, unless other groups may have been in it.
    if (earlier !== undefined && earlier.courseId !== whole) return under(earlier.courseId);

    const siblings = known.ofFamily(family);
    const [sibling] = siblings;

    if (sibling !== undefined) {
      const isOneCourse = siblings.every(({ courseId }) => courseId === sibling.courseId);

      // Beside the family's one course both show. In a family that is split, another group is
      // another course, which the family's old course shows too.
      return isOneCourse && isWide(sibling)
        ? under(sibling.courseId, sibling.also)
        : under(
            own,
            siblings.flatMap(({ also }) => also),
          );
    }

    // Nobody can have chosen a course of the family yet, so the first meeting at once decides.
    return under(weeksAtOnce(ofFamily) > 0 || before.known(own) ? own : whole);
  };

  /** Gives each group of a course its own once two of them met at once in enough weeks. */
  const split = (filings: ReadonlyArray<Filing>, planned: ReadonlyArray<Row>) => {
    const courseOf = new Map(filings.map(({ group, courseId }) => [group, courseId]));

    const apart = new Set(
      [...courseOf.values()].filter(
        (course) =>
          weeksAtOnce(planned.filter((row) => courseOf.get(groupOf(row)) === course)) >=
          weeksOfASplit,
      ),
    );

    return filings.map((filing): Filing => {
      const { courseId: whole, group, also } = filing;

      if (!apart.has(whole)) return filing;

      // The group the course is named after needs another id, or the course would be both.
      const courseId = isWide(filing) ? idOf(group) : idOf(`${group}+`);

      return { ...filing, courseId, also: sorted([...also, whole]) };
    });
  };

  const night = (
    term: Term.Id,
    all: ReadonlyArray<Row>,
    planned: ReadonlyArray<Row>,
  ): ReadonlyArray<Filing> => {
    const stored = before.filings.filter(({ termId }) => termId === term);
    const isStored = new Set(stored.map(({ group }) => group));
    const byFamily = Arr.groupBy(planned, ({ family }) => family);

    const legacy = Object.entries(byFamily).flatMap(([family, ofFamily]) =>
      before.filings.some((filing) => filing.family === family)
        ? []
        : adopted(term, family, sorted(ofFamily.map(groupOf))),
    );

    // Every new group is filed against the same filings, so their order decides nothing.
    const known = termOf(term, all, before, [...stored, ...legacy]);
    const isKnown = new Set([...isStored, ...legacy.map(({ group }) => group)]);

    const found = Object.entries(Arr.groupBy(planned, groupOf)).flatMap(([group, ofGroup]) =>
      isKnown.has(group)
        ? []
        : [filingOf(known, group, ofGroup, byFamily[ofGroup[0].family] ?? ofGroup)],
    );

    return split([...known.filings, ...found], planned);
  };

  // A substitute's or an added row says nothing about a group, nor does one without a teacher.
  const planned = rows.filter(
    (row) =>
      (row.status === "Regular" || row.status === "Cancelled") &&
      row.teachers.length > 0 &&
      !isOnce(row),
  );

  const terms = sorted([
    ...before.filings.map(({ termId }) => termId),
    ...rows.flatMap(({ term }) => term ?? []),
  ]);

  const filed = new Map(
    terms.map((term) => {
      const inTerm = (row: Row) => row.term === term;

      const filings = nightly
        ? night(term, rows.filter(inTerm), planned.filter(inTerm))
        : before.filings.filter(({ termId }) => termId === term);

      return [term, termOf(term, rows.filter(inTerm), before, filings)] as const;
    }),
  );

  const of = (row: Row): Arr.NonEmptyReadonlyArray<Course.Id> => {
    const known = row.term === undefined ? undefined : filed.get(row.term);
    const group = groupOf(row);
    const own = idOf(group);
    const filing = row.teachers.length === 0 ? undefined : known?.of(group);

    // Another group's teacher may give a course one lesson, which keeps its entry's number.
    if (filing !== undefined) {
      return [
        filing.courseId,
        ...sorted([...filing.also, ...(known?.numbered(row).flatMap(known.along) ?? [])]),
      ];
    }

    if (row.teachers.length > 0 && before.known(own)) return [own];

    const ofDay = idOf(CourseKey.onceKey(group, row.date));

    // Another group in a cancelled lesson's slot. Until a night made its course, the entry stays
    // out, rather than undo the cancellation of the course beside it.
    if (isOnce(row) || before.known(ofDay)) return [ofDay];

    if (known === undefined) return [idOf(row.family)];

    const followed = known.followed(row).flatMap(known.along);

    if (Arr.isArrayNonEmpty(followed)) return Arr.dedupe(followed);

    const siblings = known.ofFamily(row.family);
    const [sibling] = siblings;

    if (sibling === undefined) return [idOf(row.family)];

    const isOneCourse = siblings.every(({ courseId }) => courseId === sibling.courseId);

    const courses: Arr.NonEmptyReadonlyArray<Course.Id> = [
      isOneCourse ? sibling.courseId : own,
      ...siblings.flatMap(({ also }) => also),
    ];

    return Arr.dedupe(courses);
  };

  return {
    filings: Arr.sort(
      [...filed.values()].flatMap(({ filings }) => filings),
      byGroup,
    ),
    of,
  };
};

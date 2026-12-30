/**
 * The timetable as the screens read it: the day the Übersicht shows, the week Meine Woche shows,
 * where a lesson stands at a moment, free periods, double periods as one block, what changed, the
 * exam a lesson is written in, and when the Stand is old. Core reads no clock, so the caller
 * passes the school's moment (`School.now`).
 */
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { CivilDate } from "../civil-time/CivilDate.ts";
import { CivilTime } from "../civil-time/CivilTime.ts";
import type { Closure } from "../school/Closure.ts";
import type { Exam } from "../school/Exam.ts";
import type { Lesson } from "../school/Lesson.ts";
import type { School } from "../school/School.ts";

export * as Timetable from "./Timetable.ts";

/** What the rules read of an exam row. */
export type Written = Pick<Exam.Row, "courseId" | "date" | "start" | "end" | "kind">;

/** What the rules read of a lesson row, with the exam written in it (`examOf`). */
export type Timed = Pick<
  Lesson.Row,
  | "courseId"
  | "date"
  | "start"
  | "end"
  | "teacherIds"
  | "roomIds"
  | "status"
  | "change"
  | "hasOtherText"
> & { readonly exam?: Written | undefined };

const minute = 60_000;

const sameDate = (a: CivilTime.PlainDate, b: CivilTime.PlainDate) => CivilDate.order(a, b) === 0;

/**
 * The exam written in a lesson: the first of `exams` of the lesson's course on its day whose time
 * overlaps it. An exam over a double period marks both halves, so they stay one block.
 */
export const examOf = <E extends Written>(
  exams: ReadonlyArray<E>,
  lesson: Pick<Lesson.Row, "courseId" | "date" | "start" | "end">,
): Option.Option<E> =>
  Arr.findFirst(
    exams,
    (exam) =>
      exam.courseId === lesson.courseId &&
      sameDate(exam.date, lesson.date) &&
      exam.start < lesson.end &&
      lesson.start < exam.end,
  );

/** Entfall or Freisetzung: the lesson doesn't take place. */
export const isOff = (lesson: Pick<Timed, "status" | "change">): boolean =>
  lesson.status === "Cancelled" ||
  lesson.change?.kind === "Cancelled" ||
  lesson.change?.kind === "Released";

/** Where a lesson stands at a moment. A lesson that is off is never running. */
export type Phase = "Over" | "Running" | "Later";

export const phase = (lesson: Timed, now: CivilTime.Moment): Phase => {
  const day = CivilDate.order(lesson.date, now.date);

  if (day < 0 || (day === 0 && lesson.end <= now.time)) return "Over";

  return day === 0 && lesson.start <= now.time && !isOff(lesson) ? "Running" : "Later";
};

/** The minutes until a lesson ends, counting the one begun: 50 at 10:30 for 11:20, 1 at 11:19. */
export const minutesLeft = (lesson: Pick<Timed, "end">, now: CivilTime.Moment): number =>
  Math.ceil((lesson.end - now.time) / minute);

/**
 * A change that gets a note on the lesson. `Other` shows the school's stock phrase, if any, and so
 * does `Unfilled`: the teacher is gone, and the plan names nobody instead.
 */
export type NoteKind =
  | "Substitution"
  | "Unfilled"
  | "Supervised"
  | "RoomChange"
  | "Moved"
  | "Added"
  | "Other";

export type Change = Data.TaggedEnum<{
  /** The name is struck through: Entfall or Freisetzung. */
  Off: { readonly kind: "Cancelled" | "Released" };
  Note: { readonly kind: NoteKind; readonly text: string | undefined };
}>;

export const Change = Data.taggedEnum<Change>();

/** What changed about a lesson, one per lesson. `None` while it takes place as planned. */
export const change = (
  lesson: Pick<Timed, "status" | "change" | "teacherIds">,
): Option.Option<Change> => {
  const kind = lesson.change?.kind;

  if (lesson.status === "Cancelled" || kind === "Cancelled") {
    return Option.some(Change.Off({ kind: "Cancelled" }));
  }

  if (kind === "Released") return Option.some(Change.Off({ kind }));

  if (kind !== undefined && kind !== "Other") {
    return Option.some(Change.Note({ kind, text: undefined }));
  }

  const text = lesson.change?.text;

  // The import calls it a substitution when somebody takes over, also somebody it can't name.
  if (lesson.teacherIds.length === 0 && (lesson.change?.previousTeacherIds.length ?? 0) > 0) {
    return Option.some(Change.Note({ kind: "Unfilled", text }));
  }

  // The import writes an added lesson's change as `Other`, which says less than "Added".
  if (lesson.status === "Added" && text === undefined) {
    return Option.some(Change.Note({ kind: "Added", text: undefined }));
  }

  return kind === undefined ? Option.none() : Option.some(Change.Note({ kind, text }));
};

/** Two halves of a double period at most this far apart are one block. */
const blockGap = 10 * minute;

const byTime: Order.Order<Timed> = Order.combineAll([
  Order.mapInput(CivilDate.order, (lesson: Timed) => lesson.date),
  Order.mapInput(Order.Number, (lesson: Timed) => lesson.start),
  Order.mapInput(Order.String, (lesson: Timed) => lesson.courseId),
]);

const joins = (first: Timed, second: Timed) =>
  second.start >= first.end &&
  second.start - first.end <= blockGap &&
  first.status === second.status &&
  Equal.equals(first.teacherIds, second.teacherIds) &&
  Equal.equals(first.roomIds, second.roomIds) &&
  Equal.equals(first.change, second.change) &&
  first.exam === second.exam;

/**
 * The lessons in order of date and start, the halves of a double period together: two lessons of a
 * course on a day that touch and agree on teachers, rooms, status, change and exam. A block whose
 * halves differ, as when only the second is cancelled, stays two lessons.
 */
export const joined = <A extends Timed>(
  lessons: ReadonlyArray<A>,
): ReadonlyArray<Arr.NonEmptyReadonlyArray<A>> => {
  const groups: Array<Arr.NonEmptyArray<A>> = [];
  const last = new Map<string, Arr.NonEmptyArray<A>>();

  for (const lesson of Arr.sort(lessons, byTime)) {
    const key = `${lesson.courseId} ${CivilDate.format(lesson.date)}`;
    const before = last.get(key);

    if (before !== undefined && joins(Arr.lastNonEmpty(before), lesson)) {
      before.push(lesson);
    } else {
      const group: Arr.NonEmptyArray<A> = [lesson];

      last.set(key, group);
      groups.push(group);
    }
  }

  return groups;
};

/**
 * The {@link joined} lessons as one each: the first half with the last half's end, and with
 * `hasOtherText` when either has it.
 */
export const blocks = <A extends Timed>(lessons: ReadonlyArray<A>): ReadonlyArray<A> =>
  joined(lessons).map((halves) =>
    halves.length === 1
      ? halves[0]
      : {
          ...halves[0],
          end: Arr.lastNonEmpty(halves).end,
          hasOtherText: halves.some((half) => half.hasOtherText === true),
        },
  );

/** A row of a day: a lesson, or a free period between two. */
export type Row<A> = Data.TaggedEnum<{
  Lesson: { readonly lesson: A };
  Free: { readonly start: number; readonly end: number };
}>;

interface RowDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Row<this["A"]>;
}

export const Row = Data.taggedEnum<RowDefinition>();

/**
 * The day's `blocks` in order, with a free period at each start of the `week`'s published lessons
 * (halves of double periods too) that the day leaves empty between its first and last lesson, up
 * to the next start. A long lunch break starts no lesson, so it is never a free period, and neither
 * is any gap of a day in `lacking` (`Plan`).
 */
export const day = <A extends Timed>(
  lessons: ReadonlyArray<A>,
  week: ReadonlyArray<Timed>,
  lacking?: CivilTime.DateRange,
): ReadonlyArray<Row<A>> => {
  const sorted = Arr.sort(lessons, byTime);
  const first = sorted[0];
  const last = sorted.at(-1);

  if (first === undefined || last === undefined) return [];

  if (lacking !== undefined && CivilDate.contains(lacking, first.date)) {
    return sorted.map((lesson) => Row.Lesson({ lesson }));
  }

  const starts = Arr.sort(Arr.dedupe(week.map((lesson) => lesson.start)), Order.Number);

  const empty = starts.filter(
    (start) =>
      start > first.start &&
      start < last.start &&
      !sorted.some((lesson) => lesson.start <= start && start < lesson.end),
  );

  const free = empty.map((start): Row<A> => {
    const next = [...sorted.map((lesson) => lesson.start), ...starts].filter((at) => at > start);
    const ends = week.flatMap((lesson) => (lesson.start === start ? [lesson.end] : []));

    return Row.Free({ start, end: Math.min(...next, ...ends) });
  });

  const rows: ReadonlyArray<Row<A>> = [
    ...sorted.map((lesson): Row<A> => Row.Lesson({ lesson })),
    ...free,
  ];

  return Arr.sort(
    rows,
    Order.mapInput(Order.Number, (row: Row<A>) =>
      row._tag === "Lesson" ? row.lesson.start : row.start,
    ),
  );
};

/** What the Übersicht's card shows. */
export type Shown<A> = Data.TaggedEnum<{
  /** A day's rows, today's while it has a lesson ahead, else the next school day's. */
  Day: { readonly date: CivilTime.PlainDate; readonly rows: ReadonlyArray<Row<A>> };
  /** The next school day is after the last day the school has published. */
  Unpublished: { readonly date: CivilTime.PlainDate };
  /**
   * Today is in the holidays, or off: their name, their first and last day over all their pieces, and
   * the day school resumes with its lesson.
   */
  Closed: {
    readonly name: string;
    readonly since: CivilTime.PlainDate;
    readonly until: CivilTime.PlainDate;
    readonly resumes: CivilTime.PlainDate;
    readonly first: Option.Option<A>;
    /** The day begins with `first`: no missing course may meet before it ({@link mayHide}). */
    readonly opens: boolean;
  };
  /** No timetable: no lesson ahead and no Stand. */
  None: {};
  /**
   * Nothing can be said from today, `date`, on: a school day may miss its lessons before the one with the
   * `next` lesson held here.
   */
  Unsure: { readonly date: CivilTime.PlainDate; readonly next: Option.Option<CivilTime.PlainDate> };
}>;

interface ShownDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Shown<this["A"]>;
}

export const Shown = Data.taggedEnum<ShownDefinition>();

/** What the device holds of the school's timetable. */
export interface Plan<A extends Timed> {
  readonly lessons: ReadonlyArray<A>;
  readonly closures: ReadonlyArray<Pick<Closure.Row, "name" | "dates">>;
  /** `ImportStatus.coveredUntil`, absent while the school has no Stand. */
  readonly coveredUntil: CivilTime.PlainDate | undefined;
  /**
   * The Halbjahr in which one of the student's courses is missing (`TermChange`), or something for their
   * Jahrgang. A gap there may be its lesson, so it is no free period, and no day is called free.
   */
  readonly lacking?: CivilTime.DateRange | undefined;
  /**
   * The days for which a lesson of the student's courses may still be on its way to this device, or for
   * which it holds none of any course. What it holds is true, but not that nothing else takes place.
   */
  readonly unsure?: CivilTime.DateRange | undefined;
  /** The exams that no lesson holds, each as an entry of its own with its `exam`. A day counts it as a lesson. */
  readonly exams?: ReadonlyArray<A>;
}

// From 18:00 on no lesson of the day is left. The lessons held here can't tell: a later one may be missing.
const dayEnds = 18 * 3_600_000;

// A closure can't last longer than this, so the search for a school day ends.
const searchDays = 400;

/** The closure that holds `date`, with the first and the last day of its range. */
const closureOn = (plan: Pick<Plan<Timed>, "closures">, date: CivilTime.PlainDate) =>
  Arr.findFirst(plan.closures, (closure) =>
    Arr.findFirst(closure.dates, (range) => CivilDate.contains(range, date)).pipe(
      Option.map((range) => ({ name: closure.name, since: range.start, until: range.end })),
    ),
  );

/** What a day is made of, in order: the plan's lessons as {@link blocks}, and the exams beside them. */
const entries = <A extends Timed>({ lessons, exams = [] }: Pick<Plan<A>, "lessons" | "exams">) =>
  Arr.sort([...blocks(lessons), ...exams], byTime);

/** School takes place on `date`: outside closures, and at a weekend only with a lesson or an exam. */
const isSchoolDay = ({ exams = [], ...plan }: Plan<Timed>, date: CivilTime.PlainDate) =>
  Option.isNone(closureOn(plan, date)) &&
  (CivilDate.dayOfWeek(date) <= 5 ||
    [...plan.lessons, ...exams].some((entry) => sameDate(entry.date, date)));

/** The first `count` school days of `range`, Monday to Friday outside closures, or fewer if it ends. */
export const schoolDays = (
  plan: Pick<Plan<Timed>, "closures">,
  { start, end }: CivilTime.DateRange,
  count: number,
): ReadonlyArray<CivilTime.PlainDate> => {
  const days: Array<CivilTime.PlainDate> = [];

  for (
    let day = start;
    days.length < count && CivilDate.order(day, end) <= 0;
    day = CivilDate.addDays(day, 1)
  ) {
    if (CivilDate.dayOfWeek(day) <= 5 && Option.isNone(closureOn(plan, day))) days.push(day);
  }

  return days;
};

/**
 * The days without school around `date`, as a student sees them: its closure and those that adjoin
 * it, over a weekend too, because schools often write one holiday in pieces around New Year. They go
 * by the name of the longest.
 */
const holidaysOn = (plan: Plan<Timed>, date: CivilTime.PlainDate) => {
  /** The closure after `from`, or before it for -1, with nothing but a weekend between. */
  const beside = (from: CivilTime.PlainDate, step: 1 | -1) => {
    let day = CivilDate.addDays(from, step);

    while (Option.isNone(closureOn(plan, day)) && !isSchoolDay(plan, day)) {
      day = CivilDate.addDays(day, step);
    }

    return closureOn(plan, day);
  };

  // A weekend belongs to the holidays only when they go on after it.
  const own = Option.orElse(closureOn(plan, date), () =>
    isSchoolDay(plan, date)
      ? Option.none()
      : Option.flatMap(beside(date, 1), () => beside(date, -1)),
  );

  return Option.map(own, (piece) => {
    let { since, until } = piece;
    let after = beside(until, 1);
    let before = beside(since, -1);

    while (Option.isSome(after) && CivilDate.order(after.value.until, until) > 0) {
      until = after.value.until;
      after = beside(until, 1);
    }

    while (Option.isSome(before) && CivilDate.order(before.value.since, since) < 0) {
      since = before.value.since;
      before = beside(since, -1);
    }

    const pieces = plan.closures.flatMap(({ name, dates }) =>
      dates.flatMap(({ start, end }) =>
        CivilDate.order(start, until) <= 0 && CivilDate.order(end, since) >= 0
          ? [{ name, days: CivilDate.daysUntil(start, end) }]
          : [],
      ),
    );

    const [longest = piece] = Arr.sort(
      pieces,
      Order.mapInput(Order.flip(Order.Number), ({ days }: { readonly days: number }) => days),
    );

    return { name: longest.name, since, until };
  });
};

/** The school has published `date`: on or before `coveredUntil`, or any date without a Stand. */
const covered = (plan: Plan<Timed>, date: CivilTime.PlainDate) =>
  plan.coveredUntil === undefined || CivilDate.order(date, plan.coveredUntil) <= 0;

/** One range from the first of `ranges` to the last, as `Plan` names its days, or none without any. */
export const span = (
  ranges: ReadonlyArray<CivilTime.DateRange | undefined>,
): CivilTime.DateRange | undefined =>
  ranges.reduce(
    (all, each) =>
      all === undefined || each === undefined
        ? (all ?? each)
        : {
            start: CivilDate.order(each.start, all.start) < 0 ? each.start : all.start,
            end: CivilDate.order(each.end, all.end) > 0 ? each.end : all.end,
          },
    undefined,
  );

/** The exams of `date`: those the plan knows, in a lesson or without one. */
export const examsOn = (
  { exams = [], lessons }: Pick<Plan<Timed>, "exams" | "lessons">,
  date: CivilTime.PlainDate,
): ReadonlyArray<Written> =>
  [...exams, ...lessons]
    .flatMap(({ exam }) => exam ?? [])
    .filter((exam) => sameDate(exam.date, date));

// What a school writes beside a lesson that is off and means only that. "Aufgaben" or "Klausur" don't.
const plain: ReadonlySet<string> = new Set(["Entfall", "Ausfall", "Freisetzung"]);

/** The school's word beside a lesson that is off, where it may still need the student: "Aufgaben". */
export const asks = (lesson: Pick<Timed, "status" | "change">): string | undefined => {
  const text = lesson.change?.text;

  return isOff(lesson) && text !== undefined && !plain.has(text) ? text : undefined;
};

/** Whether a lesson of `date` {@link asks}, or may: the school wrote a text the import dropped. */
export const asksOn = ({ lessons }: Pick<Plan<Timed>, "lessons">, date: CivilTime.PlainDate) =>
  lessons.some(
    (lesson) =>
      sameDate(lesson.date, date) &&
      (asks(lesson) !== undefined || (isOff(lesson) && lesson.hasOtherText === true)),
  );

/** Whether a lesson may be missing on this device from `from` to `to` (`Plan.unsure`). */
export const mayMiss = (
  { unsure }: Pick<Plan<Timed>, "unsure">,
  from: CivilTime.PlainDate,
  to: CivilTime.PlainDate,
): boolean =>
  unsure !== undefined &&
  CivilDate.order(unsure.start, to) <= 0 &&
  CivilDate.order(unsure.end, from) >= 0;

/**
 * Whether nobody can say here when `date` starts, has a break or ends: it {@link mayMiss} a lesson, or a
 * course is missing (`Plan.lacking`), whose times the device doesn't know. Beside a missing course the
 * lessons it holds may still be named with their times. A free weekend hides nothing.
 */
export const mayHide = (plan: Plan<Timed>, date: CivilTime.PlainDate): boolean =>
  isSchoolDay(plan, date) &&
  (mayMiss(plan, date, date) ||
    (plan.lacking !== undefined && CivilDate.contains(plan.lacking, date)));

/** A date whose lessons count: published and outside closures. */
const counts = (plan: Plan<Timed>, date: CivilTime.PlainDate) =>
  covered(plan, date) && Option.isNone(closureOn(plan, date));

/**
 * The lessons of `range` that take place in the school's eyes: published, outside closures and not
 * off. The halves of a double period count as two, as the school counts its lessons.
 */
export const takingPlace = <A extends Timed>(
  plan: Plan<A>,
  range: CivilTime.DateRange,
): ReadonlyArray<A> =>
  plan.lessons.filter(
    (lesson) =>
      CivilDate.contains(range, lesson.date) && !isOff(lesson) && counts(plan, lesson.date),
  );

/**
 * From the earliest start to the latest end of all the lessons that `week` draws in any week, so every
 * week can stand on one scale. `None` without any.
 */
export const hours = (
  plan: Plan<Timed>,
): Option.Option<{ readonly start: number; readonly end: number }> => {
  const taking = entries(plan).filter(
    (lesson) => CivilDate.dayOfWeek(lesson.date) <= saturday && counts(plan, lesson.date),
  );

  return taking.length === 0
    ? Option.none()
    : Option.some({
        start: Math.min(...taking.map((lesson) => lesson.start)),
        end: Math.max(...taking.map((lesson) => lesson.end)),
      });
};

/**
 * Who teaches each course, by most of its lessons as they were planned: a teacher replaced for a day
 * still counts, and their replacement doesn't.
 */
export const teachers = (
  lessons: ReadonlyArray<Pick<Timed, "courseId" | "teacherIds" | "change">>,
): ReadonlyMap<string, string> => {
  const planned = lessons.flatMap(({ courseId, teacherIds, change: changed }) =>
    Option.match(Arr.head([...(changed?.previousTeacherIds ?? []), ...teacherIds]), {
      onNone: () => [],
      onSome: (teacher) => [{ courseId, teacher }],
    }),
  );

  const often = Order.mapInput(
    Order.flip(Order.Number),
    ({ lessons: count }: { readonly lessons: number }) => count,
  );

  return new Map(
    Object.entries(Arr.groupBy(planned, (each) => each.courseId)).map(([courseId, ofCourse]) => {
      const counted = Object.entries(Arr.groupBy(ofCourse, (each) => each.teacher)).map(
        ([teacher, given]) => ({ teacher, lessons: given.length }),
      );

      return [courseId, Arr.sort(counted, often)[0]?.teacher ?? ofCourse[0].teacher] as const;
    }),
  );
};

/** Days a lesson stays published after its day (D113). The server then removes it from devices. */
export const keptDays = 28;

/** The oldest day whose lessons the server keeps on `today`, the school's date. */
export const oldestKept = (today: CivilTime.PlainDate) => CivilDate.addDays(today, -keptDays);

/** The Monday of the week that holds `date`. */
const mondayOf = (date: CivilTime.PlainDate) =>
  CivilDate.addDays(date, 1 - CivilDate.dayOfWeek(date));

/**
 * The lessons of the week from `monday` that take place in the school's eyes (`counts`). The halves
 * of double periods stay apart, as `day` needs them.
 */
const published = <A extends Timed>(plan: Plan<A>, monday: CivilTime.PlainDate) => {
  const sunday = CivilDate.addDays(monday, 6);

  return plan.lessons.filter(
    (lesson) =>
      CivilDate.contains({ start: monday, end: sunday }, lesson.date) && counts(plan, lesson.date),
  );
};

/**
 * The day the Übersicht shows at `now`: its closure, else today before its first lesson and until the last
 * one that takes place has ended, or the last of all where every one is off. Else the next date with a
 * lesson up to `coveredUntil`, or the first school day after it. `Unsure` where a day before that may only
 * miss its lessons (`Plan.unsure`).
 */
export const shown = <A extends Timed>(plan: Plan<A>, now: CivilTime.Moment): Shown<A> => {
  const lessons = entries(plan);
  const on = (date: CivilTime.PlainDate) => lessons.filter((lesson) => sameDate(lesson.date, date));

  /** The first school day from `date` on, `date` itself included. */
  const schoolDayFrom = (date: CivilTime.PlainDate) =>
    Arr.findFirst(Arr.range(0, searchDays), (days) => {
      const candidate = CivilDate.addDays(date, days);

      return isSchoolDay(plan, candidate) ? Option.some(candidate) : Option.none();
    }).pipe(Option.getOrElse(() => date));

  const dayOf = (date: CivilTime.PlainDate): Shown<A> =>
    Shown.Day({ date, rows: day(on(date), published(plan, mondayOf(date)), plan.lacking) });

  const closure = holidaysOn(plan, now.date);

  if (Option.isSome(closure)) {
    const resumes = schoolDayFrom(CivilDate.addDays(closure.value.until, 1));
    const taking = on(resumes).filter((lesson) => !isOff(lesson) || lesson.exam !== undefined);

    // Of lessons that start together, the one with an exam.
    const written = taking.find(
      ({ start, exam }) => start === taking[0]?.start && exam !== undefined,
    );

    return Shown.Closed({
      ...closure.value,
      resumes,
      first:
        covered(plan, resumes) && !mayMiss(plan, resumes, resumes)
          ? Option.fromUndefinedOr(written ?? taking[0]).pipe(
              Option.filter(
                (lesson) => !examsOn(plan, resumes).some((exam) => exam.start < lesson.start),
              ),
            )
          : Option.none(),
      opens: !mayHide(plan, resumes),
    });
  }

  const today = covered(plan, now.date) ? on(now.date) : [];
  const firstStart = Math.min(...today.map((lesson) => lesson.start));

  const needed = today.filter((lesson) => !isOff(lesson) || lesson.exam !== undefined);
  // A day that needs the student for nothing stays until school would have ended.
  const lasting = needed.length === 0 ? today : needed;

  if (
    lasting.some((lesson) => lesson.end > now.time) ||
    (today.length > 0 && now.time < firstStart)
  ) {
    return dayOf(now.date);
  }

  const next = Arr.findFirst(
    lessons,
    (lesson) => CivilDate.order(lesson.date, now.date) > 0 && counts(plan, lesson.date),
  );

  // Today is still ahead when none of its lessons was published.
  const ahead = today.length === 0 ? now.date : CivilDate.addDays(now.date, 1);

  /** A school day before `date` holds no lesson here, and may still have one. */
  const skips = (date: CivilTime.PlainDate) =>
    Arr.unfold(now.time >= dayEnds ? CivilDate.addDays(now.date, 1) : ahead, (day) =>
      CivilDate.order(day, date) < 0
        ? Option.some([day, CivilDate.addDays(day, 1)])
        : Option.none(),
    ).some((day) => isSchoolDay(plan, day) && mayMiss(plan, day, day));

  if (Option.isSome(next)) {
    const { date } = next.value;

    return skips(date) ? Shown.Unsure({ date: now.date, next: Option.some(date) }) : dayOf(date);
  }

  if (plan.coveredUntil === undefined) return Shown.None();

  const afterCovered = CivilDate.addDays(plan.coveredUntil, 1);

  const date = schoolDayFrom(CivilDate.order(afterCovered, ahead) > 0 ? afterCovered : ahead);

  return skips(date)
    ? Shown.Unsure({ date: now.date, next: Option.none() })
    : Shown.Unpublished({ date });
};

/** What is good about a day's changes: every lesson is off, or those `missed` before the first are. */
export type News<A> = Data.TaggedEnum<{
  Off: {};
  Late: { readonly missed: ReadonlyArray<A> };
}>;

interface NewsDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: News<this["A"]>;
}

export const News = Data.taggedEnum<NewsDefinition>();

/**
 * The good news of `date`, a day {@link shown} picked, only where nothing may still need the student: the device holds the whole day,
 * nobody else teaches at the time of a lesson that is off, the school wrote no word of its own beside it,
 * and no exam takes its place. Whoever believes it stays at home.
 */
export const goodNews = <A extends Timed>(
  plan: Plan<A>,
  date: CivilTime.PlainDate,
): Option.Option<News<A>> => {
  const lessons = entries(plan).filter((lesson) => sameDate(lesson.date, date));

  const [first] = Arr.sort(
    lessons.filter((lesson) => !isOff(lesson)),
    byTime,
  );

  const start = first?.start ?? Infinity;

  const missed = Arr.sort(
    lessons.filter((lesson) => isOff(lesson) && lesson.start < start),
    byTime,
  );

  const isSure =
    missed.length > 0 &&
    !mayHide(plan, date) &&
    missed.every((lesson) => lesson.end <= start) &&
    !asksOn({ lessons: missed }, date) &&
    !examsOn(plan, date).some((exam) => exam.start < start);

  if (!isSure) return Option.none();

  return Option.some(first === undefined ? News.Off() : News.Late({ missed }));
};

/**
 * The course's first lesson on a day after `after` that takes place: not off, outside closures,
 * and published. That is when homework given on `after` is due, but never before `today`, where
 * due dates start (`HomeworkDates.dueDates`). `None` while the device holds none, as before the
 * school publishes the next week.
 */
export const nextLesson = <A extends Timed>(
  plan: Plan<A>,
  course: string,
  after: CivilTime.PlainDate,
  today: CivilTime.PlainDate,
): Option.Option<A> =>
  Arr.findFirst(
    Arr.sort(plan.lessons, byTime),
    (lesson) =>
      lesson.courseId === course &&
      CivilDate.order(lesson.date, after) > 0 &&
      CivilDate.order(lesson.date, today) >= 0 &&
      !isOff(lesson) &&
      counts(plan, lesson.date),
  );

/**
 * The Monday of the school week that holds `date`, or of the next one on Saturday and Sunday, when
 * the week just over has nothing left to show.
 */
export const schoolWeek = (date: CivilTime.PlainDate): CivilTime.PlainDate => {
  const weekday = CivilDate.dayOfWeek(date);

  return CivilDate.addDays(date, weekday <= 5 ? 1 - weekday : 8 - weekday);
};

/** A lesson in its day's column, sharing it with the lessons it overlaps as one of `lanes`. */
export interface Placed<A> {
  readonly lesson: A;
  /** From 0, left to right. */
  readonly lane: number;
  readonly lanes: number;
}

/** A day of the week as Meine Woche shows it. */
export type Column<A> = Data.TaggedEnum<{
  Open: { readonly date: CivilTime.PlainDate; readonly lessons: ReadonlyArray<Placed<A>> };
  /** In a closure: its name and the last day of its range. */
  Closed: {
    readonly date: CivilTime.PlainDate;
    readonly name: string;
    readonly until: CivilTime.PlainDate;
  };
  /** After the last day the school has published. */
  Unpublished: { readonly date: CivilTime.PlainDate };
  /** Before `oldestKept`, and the device holds no lesson of it any more. */
  Expired: { readonly date: CivilTime.PlainDate };
}>;

interface ColumnDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: Column<this["A"]>;
}

export const Column = Data.taggedEnum<ColumnDefinition>();

/** The week Meine Woche shows. */
export interface Week<A> {
  /** Monday to Friday, and Saturday when a lesson falls on it. */
  readonly columns: ReadonlyArray<Column<A>>;
  /**
   * From the earliest start to the latest end of the week's lessons, with each start as a label.
   * `None` when no lesson takes place.
   */
  readonly hours: Option.Option<{
    readonly start: number;
    readonly end: number;
    readonly starts: ReadonlyArray<number>;
  }>;
  /** The lessons that take place, halves of double periods apart, for `day`. */
  readonly published: ReadonlyArray<A>;
  /** `Plan.lacking`, which {@link day} needs too. */
  readonly lacking?: CivilTime.DateRange | undefined;
}

/**
 * Lanes for a day's lessons in order of start: lessons that overlap, directly or through others,
 * share the column, each in the first lane free at its start.
 */
const lanes = <A extends Timed>(lessons: ReadonlyArray<A>): ReadonlyArray<Placed<A>> => {
  const placed: Array<Placed<A>> = [];
  let group: Array<{ readonly lesson: A; readonly lane: number }> = [];
  let ends: Array<number> = [];

  const close = () => {
    for (const each of group) placed.push({ ...each, lanes: ends.length });
    group = [];
    ends = [];
  };

  for (const lesson of lessons) {
    if (group.length > 0 && ends.every((end) => end <= lesson.start)) close();

    const free = ends.findIndex((end) => end <= lesson.start);
    const lane = free === -1 ? ends.length : free;

    ends[lane] = lesson.end;
    group.push({ lesson, lane });
  }

  close();

  return placed;
};

const saturday = 6;

/**
 * The week from `monday` on `today`: a column per day, closed in a closure, expired before
 * `oldestKept` once the device holds none of its lessons, unpublished after `coveredUntil` whatever
 * lessons the device still holds for it, and else its `blocks` side by side where they overlap.
 */
export const week = <A extends Timed>(
  plan: Plan<A>,
  monday: CivilTime.PlainDate,
  today: CivilTime.PlainDate,
): Week<A> => {
  const lessons = entries(plan);
  const oldest = oldestKept(today);

  const columns = Arr.range(0, saturday - 1).map((offset): Column<A> => {
    const date = CivilDate.addDays(monday, offset);
    const closed = closureOn(plan, date);

    if (Option.isSome(closed)) {
      const { name, until } = closed.value;

      return Column.Closed({ date, name, until });
    }

    const ofDay = lessons.filter((lesson) => sameDate(lesson.date, date));

    // The device can't tell a day without school from one whose lessons the server removed. A
    // device offline for weeks holds an old `coveredUntil`, so this goes before `Unpublished`.
    if (ofDay.length === 0 && CivilDate.order(date, oldest) < 0) return Column.Expired({ date });

    if (!covered(plan, date)) return Column.Unpublished({ date });

    return Column.Open({
      date,
      lessons: lanes(ofDay),
    });
  });

  const shown = columns.filter(
    (column, offset) =>
      offset < saturday - 1 || (column._tag === "Open" && column.lessons.length > 0),
  );

  const drawn = shown.flatMap((column) =>
    column._tag === "Open" ? column.lessons.map(({ lesson }) => lesson) : [],
  );

  return {
    columns: shown,
    hours:
      drawn.length === 0
        ? Option.none()
        : Option.some({
            start: Math.min(...drawn.map((lesson) => lesson.start)),
            end: Math.max(...drawn.map((lesson) => lesson.end)),
            starts: Arr.sort(Arr.dedupe(drawn.map((lesson) => lesson.start)), Order.Number),
          }),
    published: published(plan, monday),
    lacking: plan.lacking,
  };
};

/** Once the import read this long ago, the Stand says so. */
export const staleAfter = 60 * minute;

// The import sleeps at night, so a Stand that ages then would be noise. Wall-clock times at the
// school. A healthy import at IGS keeps its Stand under an hour old from 05:31 to 22:20
// (`IgsLilienthal.test.ts`), so the window leaves the nightly run half an hour and closes before.
const awake = { from: 6 * 60 * minute, until: 22 * 60 * minute };

// Clocks differ by a little, and a Stand reaches the device soon after the import read it.
const clockSlack = 10 * minute;

/** What a screen has to say about how old its plan is. */
export type Age = Data.TaggedEnum<{
  /** When the import last read the school's timetable, as the school's clock showed it. */
  Old: { readonly read: CivilTime.Moment };
  /** The import read after the device's now, so the device's clock is behind, and maybe its day. */
  ClockBehind: {};
}>;

export const Age = Data.taggedEnum<Age>();

/** The night's last moment at which the import still ran: this evening's or yesterday's. */
const evening = (now: CivilTime.Moment): CivilTime.Moment => ({
  date: now.time >= awake.until ? now.date : CivilDate.addDays(now.date, -1),
  time: awake.until,
});

/**
 * The age of a plan the import last read at `observedAt`, once a screen has to say it. By day that
 * is more than an hour before `now`. At night the import sleeps, so what counts is whether the plan
 * was old already as the evening ended. `None` while the plan is fresh.
 */
export const age = (observedAt: number, now: School.Now): Option.Option<Age> => {
  if (observedAt - now.at > clockSlack) return Option.some(Age.ClockBehind());

  const read = CivilTime.momentIn(observedAt, now.timeZone);
  const isDay = now.time >= awake.from && now.time < awake.until;
  const { date, time } = evening(now);
  const days = CivilDate.order(read.date, date);

  const isOld = isDay
    ? now.at - observedAt > staleAfter
    : days < 0 || (days === 0 && read.time < time - staleAfter);

  return isOld ? Option.some(Age.Old({ read })) : Option.none();
};

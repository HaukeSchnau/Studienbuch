import { assert, describe, it } from "@effect/vitest";
import { CivilTime, Course, SchoolYear } from "@stu/core";
import * as Effect from "effect/Effect";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Metrics } from "./evaluation/Metrics.ts";
import { Students } from "./evaluation/Students.ts";
import { TinySchool } from "./evaluation/TinySchool.ts";
import { Truth } from "./evaluation/Truth.ts";
import { ImportIds } from "./ImportIds.ts";
import { ImportTesting } from "./ImportTesting.ts";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { SchoolImport } from "./SchoolImport.ts";
import { SelfCheck } from "./SelfCheck.ts";

const thisYear = SchoolYear.Id.make("2026");

const { morning, today } = ImportTesting;

/** The nightly run's input on Monday of 2026-W45: its lessons and the students' own views. */
const night = Effect.gen(function* () {
  const { result } = yield* ImportTesting.naive(TinySchool.corpus);
  const state = SchoolImport.apply(SchoolImport.empty, result);
  const days = { start: today, end: CivilTime.addDays(today, 27) };
  const { client } = yield* RecordedWebUntis.make(TinySchool.corpus.reads, { asOf: morning });

  const { views } = yield* Truth.readViews(
    client,
    [{ start: CivilTime.format(days.start), end: CivilTime.format(days.end) }],
    ["STUDENT"],
    (student) => SchoolProfile.readsStudent(TinySchool.profile, student),
  );

  return {
    students: [...views.values()],
    lessons: Metrics.lessonsOf(state),
    terms: state.terms,
    offered: state,
    classify: TinySchool.profile.classify,
    days,
    earlier: [],
    kept: [],
  } satisfies SelfCheck.Input;
});

const meets = (dates: ReadonlyArray<string>, subject: string, teacher: number, start: number) =>
  dates.map((date, n): Metrics.TruthEntry => ({
    date,
    ids: [teacher * 100 + start * 10 + n],
    start,
    end: start + 1,
    status: "Regular",
    teachers: [teacher],
    rooms: [],
    previousTeachers: [],
    plannedTeachers: [teacher],
    plannedTeacherNames: [],
    previousRooms: [],
    subjects: [subject],
    classes: ["12"],
  }));

const view = (
  id: number,
  entries: ReadonlyArray<Metrics.TruthEntry>,
  weeks: ReadonlyArray<string>,
): Truth.View => ({
  type: "STUDENT",
  id,
  name: `student ${id}`,
  entries,
  weeks: new Set(weeks),
  hidden: new Set(),
  classes: [],
});

// 25/26's grade 12: Latin meets on Tuesdays and Spanish on Mondays, and WebUntis shows both
// Thursday lunch slots to the whole cohort. The night's window starts on Wednesday of 2026-W46.
const latin = meets(["2026-11-03", "2026-11-10"], "la1", 1, 8);
const spanish = meets(["2026-11-02", "2026-11-09"], "sn1", 2, 8);
const lunch = meets(["2026-11-05", "2026-11-12"], "la1", 1, 13);
const spanishLunch = meets(["2026-11-05", "2026-11-12"], "sn1", 2, 13);
const windowStart = "2026-11-11";

const earlierDays = [
  "2026-11-02",
  "2026-11-03",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
  "2026-11-09",
  "2026-11-10",
];

const weekOf = (date: string) => (date < "2026-11-09" ? "2026-W45" : "2026-W46");

const term = [
  [1, [...latin, ...lunch, ...spanishLunch]],
  [2, [...spanish, ...lunch, ...spanishLunch]],
  [3, [...lunch, ...spanishLunch]],
] as const;

/** The term's views from the window's start on. */
const tonight = term.map(([id, entries]) =>
  view(
    id,
    entries.filter(({ date }) => date >= windowStart),
    ["2026-W46", "2026-W47"],
  ),
);

/** The store's views of `days`, of the students `holds` says it has a view of on each. */
const stored = (
  days: ReadonlyArray<string>,
  holds: (student: number, day: string) => boolean = () => true,
) =>
  days.map((day) => ({
    day,
    students: term.flatMap(([id, entries]) =>
      holds(id, day)
        ? [
            view(
              id,
              entries.filter(({ date }) => date === day),
              [weekOf(day)],
            ),
          ]
        : [],
    ),
  }));

const entriesOf = (views: ReadonlyArray<Truth.View>) => views.map(({ entries }) => entries);

describe("SelfCheck", () => {
  it.effect("judges a group's other slot before the window as the harness does the term", () =>
    Effect.gen(function* () {
      const { terms } = yield* night;

      const harness = Students.attended(
        term.map(([id, entries]) => view(id, entries, ["2026-W45", "2026-W46", "2026-W47"])),
        () => terms[0]?.id,
      ).map((each) => ({
        ...each,
        entries: each.entries.filter(({ date }) => date >= windowStart),
      }));

      const judged = SelfCheck.attended({
        students: tonight,
        earlier: stored(earlierDays),
        terms,
      });

      assert.deepStrictEqual(entriesOf(judged), entriesOf(harness));
      // The window alone shows no other slot, so it would keep every lunch.
      assert.deepStrictEqual(entriesOf(judged)[2], []);
    }),
  );

  it.effect.each([
    { name: "the store holds no earlier day", earlier: stored([]) },
    {
      name: "the earlier days hold no other slot",
      earlier: stored(["2026-11-04", "2026-11-05", "2026-11-06"]),
    },
    {
      // It can't tell whether they attend Spanish on Mondays or Latin on Tuesdays.
      name: "the store lacks a student's views of the other slots' days",
      earlier: stored(
        earlierDays,
        (student, day) => student !== 3 || ![...spanish, ...latin].some(({ date }) => date === day),
      ),
      student: 3,
    },
    {
      name: "the store holds no earlier view of a student",
      earlier: stored(earlierDays, (student) => student !== 3),
      student: 3,
    },
  ])("judges as the window alone when $name", ({ earlier, student }) =>
    Effect.gen(function* () {
      const { terms } = yield* night;
      const judged = SelfCheck.attended({ students: tonight, earlier, terms });
      const n = tonight.findIndex(({ id }) => id === student);

      assert.deepStrictEqual(
        student === undefined ? entriesOf(judged) : entriesOf(judged)[n],
        student === undefined ? entriesOf(tonight) : tonight[n]?.entries,
      );
    }),
  );

  it.effect("shows a course split after the Kurswahl was kept as missing lessons", () =>
    Effect.gen(function* () {
      const input = yield* night;
      const first = SelfCheck.score(input);
      const de = ImportIds.course(TinySchool.profile.id, thisYear, "DE/11.1");
      const split = Course.Id.make("split-de");

      const moved = input.lessons.filter(
        ({ courseId, date }) => courseId === de && date >= "2026-11-16",
      );

      const later = SelfCheck.score({
        ...input,
        lessons: input.lessons.map((lesson) =>
          moved.includes(lesson) ? { ...lesson, courseId: split } : lesson,
        ),
        kept: first.kept,
      });

      const { studentWeeks } = first.measured;
      // Each lesson of `DE/11.1` is one of its three students' entries.
      const missing = 3 * moved.length;

      assert.isAbove(moved.length, 0);

      assert.deepStrictEqual(
        {
          chosen: later.measured.chosen,
          kept: later.kept,
          recall: later.measured.studentWeeks.recall,
          ghostCourses: later.measured.ghostCourses,
        },
        {
          chosen: 0,
          kept: first.kept,
          recall: Metrics.fraction(studentWeeks.recall.right - missing, studentWeeks.recall.of),
          ghostCourses: first.measured.ghostCourses + 1,
        },
      );
    }),
  );

  // The same lessons as above, now of a course the import offers to 11.1 as required, as it does
  // a project week that turns up mid-term.
  it.effect(
    "gives a student the course their class joins them to, created after the Kurswahl",
    () =>
      Effect.gen(function* () {
        const input = yield* night;
        const first = SelfCheck.score(input);
        const de = ImportIds.course(TinySchool.profile.id, thisYear, "DE/11.1");
        const event = Course.Id.make("event-11.1");

        const moved = input.lessons.filter(
          ({ courseId, date }) => courseId === de && date >= "2026-11-16",
        );

        const ofClass = input.offered.classes.flatMap(({ id, name }) =>
          name === "11.1" ? [id] : [],
        );

        const later = SelfCheck.score({
          ...input,
          lessons: input.lessons.map((lesson) =>
            moved.includes(lesson) ? { ...lesson, courseId: event } : lesson,
          ),
          offered: {
            ...input.offered,
            offerings: [
              ...input.offered.offerings,
              ...input.offered.terms.map((term) => ({
                id: `${event}@${term.id}`,
                courseId: event,
                termId: term.id,
                gradeLevels: [11],
                classIds: ofClass,
              })),
            ],
          },
          kept: first.kept,
        });

        assert.isAbove(moved.length, 0);
        assert.isAbove(ofClass.length, 0);

        assert.deepStrictEqual(
          {
            recall: later.measured.studentWeeks.recall,
            ghostCourses: later.measured.ghostCourses,
          },
          {
            recall: first.measured.studentWeeks.recall,
            ghostCourses: first.measured.ghostCourses,
          },
        );
      }),
  );

  it.effect("takes no Kurswahl while WebUntis hides one of its opening days", () =>
    Effect.gen(function* () {
      const input = yield* night;

      const students = input.students.map((student) =>
        student.id === 501 ? { ...student, hidden: new Set(["2026-11-04"]) } : student,
      );

      const { kept } = SelfCheck.score({ ...input, students });

      assert.deepStrictEqual(kept.map(({ student }) => student).includes(501), false);
    }),
  );

  it.effect("drops the Kurswahlen of a term that ended", () =>
    Effect.gen(function* () {
      const input = yield* night;
      const { kept } = SelfCheck.score(input);
      const [one] = kept;

      const ended = {
        ...input,
        terms: input.terms.map((term) => ({ ...term, end: "2026-11-01" })),
      };

      assert.deepStrictEqual(
        {
          students: kept.length,
          opening: one?.opening,
          ended: SelfCheck.score({ ...ended, kept }).kept,
        },
        { students: 8, opening: ["2026-W45", "2026-W46"], ended: [] },
      );
    }),
  );
});

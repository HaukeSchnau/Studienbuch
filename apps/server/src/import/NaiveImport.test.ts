import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { CivilTime, SchoolYear } from "@stu/core";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import type { Corpus } from "./corpus/Corpus.ts";
import { NamedSchoolTesting } from "./corpus/NamedSchoolTesting.ts";
import type { Policy } from "./corpus/Policy.ts";
import { TinySchool } from "./evaluation/TinySchool.ts";
import { ImportIds } from "./ImportIds.ts";
import { ImportTesting } from "./ImportTesting.ts";
import type { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { SchoolImport } from "./SchoolImport.ts";

const { list, object, planted } = NamedSchoolTesting;
const school = TinySchool.profile.id;
const year = SchoolYear.Id.make("2026");
const course = (key: string) => ImportIds.course(school, year, key);
const entriesOf = (resource: number) => RecordedWebUntis.paths.entries(10, "CLASS", resource);
const classes = RecordedWebUntis.paths.filter(10, "CLASS");

/** The invented school with `11.1` gone from the class directory. */
const withoutClass111 = planted(TinySchool.corpus, classes, (body) => {
  body.classes = list(body.classes).filter((each) => object(object(each).class).id !== 111);
});

/** The same without a recording of `11.1`'s view either, so a read of it fails. */
const withoutView111 = {
  ...withoutClass111,
  reads: new Map([...withoutClass111.reads].filter(([path]) => path !== entriesOf(111))),
};

const thisWeek = { start: "2026-11-02", end: "2026-11-06" };
const nextWeek = { start: "2026-11-09", end: "2026-11-13" };

const laterWeeks = [
  { start: "2026-11-16", end: "2026-11-20" },
  { start: "2026-11-23", end: "2026-11-27" },
];

const lessonCovers = (result: SchoolImport.ImportResult) =>
  result.covers.filter(({ rows }) => rows === "lessons").map(({ start, end }) => ({ start, end }));

/** The day of an entries body, to change in place. */
const dayOf = (body: NamedSchoolTesting.Mutable, date: string) =>
  object(list(body.days).find((day) => object(day).date === date));

/** When Monday's `MA-E` group meets, 11:30. */
const maEStart = 41_400_000;

/**
 * The invented school with a second row of `MA-E` in `12` on Monday of W45, at the first group's
 * time under teacher `LB` in `R102`, or no teacher when `teacher` is false, added when `added`,
 * and the `cancelled` one of the two rows cancelled.
 */
const withSecondMaE = (cancelled: "first" | "second" | undefined, teacher = true, added = false) =>
  planted(TinySchool.corpus, entriesOf(112), (body) => {
    const day = dayOf(body, "2026-11-02");
    const entries = list(day.gridEntries);
    const first = object(entries[0]);
    const second = object(structuredClone(first));

    second.ids = [9001];
    object(object(list(second.position1)[0]).current).shortName = "LB";
    object(object(list(second.position3)[0]).current).shortName = "R102";

    if (!teacher) second.position1 = null;

    if (added) second.status = "ADDITIONAL";

    if (cancelled === "first") first.status = "CANCELLED";

    if (cancelled === "second") second.status = "CANCELLED";

    day.gridEntries = [...entries, second];
  });

describe("NaiveImport", () => {
  it.effect("covers the days of each week every class answered for", () =>
    Effect.gen(function* () {
      const { result, log } = yield* ImportTesting.naive(TinySchool.corpus);

      // Its answers leave out weekends, which therefore delete nothing.
      assert.deepStrictEqual(lessonCovers(result), [thisWeek, nextWeek, ...laterWeeks]);
      assert.isFalse(SchoolImport.deletes(result, "lessons", "2026-11-07"));
      assert.deepStrictEqual(log.notCaptured, []);
    }),
  );

  // A week cut by the window, or by an answer that isn't whole, says nothing about every lesson.
  it.effect("counts the school's texts only over class weeks it read whole", () =>
    Effect.gen(function* () {
      const onFriday = planted(TinySchool.corpus, entriesOf(112), (body) => {
        for (const entry of list(dayOf(body, "2026-11-06").gridEntries)) {
          object(entry).lessonInfo = "Bücher mitbringen";
        }
      });

      const otherClass = planted(onFriday, entriesOf(112), (body) => {
        object(dayOf(body, "2026-11-03").resource).shortName = "13";
      });

      const friday = { today: CivilTime.addDays(ImportTesting.today, 4) };

      const runs = yield* Effect.all(
        [
          ImportTesting.naive(onFriday),
          ImportTesting.naive(onFriday, friday),
          ImportTesting.naive(otherClass),
        ],
        { concurrency: 1 },
      );

      // Three classes and four weeks, less Friday's cut week, and less the week of `12`.
      assert.deepStrictEqual(
        runs.map(({ result: { writtenBeside } }) => [
          writtenBeside?.classWeeks,
          writtenBeside?.fields.lessonInfo?.fullWeeks,
        ]),
        [
          [12, 0],
          [9, 0],
          [11, 0],
        ],
      );
    }),
  );

  it.effect("doesn't cover a week whose answer names another class than the one asked for", () =>
    Effect.gen(function* () {
      const corpus = planted(TinySchool.corpus, entriesOf(111), (body) => {
        dayOf(body, "2026-11-03").resource = {
          id: 112,
          shortName: "12",
          longName: "12",
          displayName: "12",
        };
      });

      const { result } = yield* ImportTesting.naive(corpus);

      assert.deepStrictEqual(lessonCovers(result), [nextWeek, ...laterWeeks]);

      // The day's entries are another class's, so none of them became a lesson of `11.1`'s.
      assert.isFalse(
        result.lessons.some(
          ({ courseId, date }) => courseId === course("EN/11.1") && date === "2026-11-03",
        ),
      );
    }),
  );

  // The directory's name decides the course, so an answer that calls `11.1` by another name
  // neither files its lessons under that class nor counts as read.
  it.effect("doesn't cover a week whose answer gives the class another name", () =>
    Effect.gen(function* () {
      const corpus = planted(TinySchool.corpus, entriesOf(111), (body) => {
        object(dayOf(body, "2026-11-04").resource).shortName = "13";
      });

      const { result } = yield* ImportTesting.naive(corpus);

      assert.deepStrictEqual(lessonCovers(result), [nextWeek, ...laterWeeks]);

      assert.isFalse(
        result.lessons.some(
          ({ courseId, date }) => courseId === course("DE/13") && date === "2026-11-04",
        ),
      );
    }),
  );

  it.effect.each([
    {
      name: "makes parallel groups, two rows of a subject and class at once, a course each",
      cancelled: undefined,
      lessons: [
        { courseId: course("MA-E/12/LB"), teachers: [202], rooms: [302], entries: [[9001]] },
        { courseId: course("MA-E/12/LC"), teachers: [203], rooms: [303], entries: [[1104]] },
      ],
    },
    {
      // corpus v1: PW1's lesson of 10 February 2026, cancelled, and its substitute's PW1 in its
      // room and slot for twelve other students.
      name: "makes another teacher's group planned in a cancelled lesson's slot a course of its own",
      cancelled: "first" as const,
      lessons: [
        { courseId: course("MA-E/12"), teachers: [203], rooms: [303], entries: [[1104]] },
        {
          courseId: course("MA-E/12/LB@2026-11-02"),
          teachers: [202],
          rooms: [302],
          entries: [[9001]],
        },
      ],
    },
    {
      // The first group meets every week, so a lesson of another teacher's cancelled beside it
      // leaves its course as it is.
      name: "keeps a group that meets elsewhere in the family's course beside a cancelled lesson",
      cancelled: "second" as const,
      lessons: [
        {
          courseId: course("MA-E/12"),
          teachers: [202, 203],
          rooms: [302, 303],
          entries: [[1104], [9001]],
        },
      ],
    },
    {
      name: "makes a cancelled lesson and a row added in its slot one lesson",
      cancelled: "first" as const,
      added: true,
      lessons: [
        {
          courseId: course("MA-E/12"),
          teachers: [202, 203],
          rooms: [302, 303],
          entries: [[1104], [9001]],
        },
      ],
    },
    {
      name: "makes a row without a teacher next to a group's row in one slot one lesson",
      cancelled: undefined,
      teacher: false,
      lessons: [
        {
          courseId: course("MA-E/12"),
          teachers: [203],
          rooms: [302, 303],
          entries: [[1104], [9001]],
        },
      ],
    },
  ])("$name", ({ cancelled, teacher, added, lessons }) =>
    Effect.gen(function* () {
      const { result } = yield* ImportTesting.naive(withSecondMaE(cancelled, teacher, added));

      const byCourse = (a: { courseId: string }, b: { courseId: string }) =>
        a.courseId.localeCompare(b.courseId);

      assert.deepStrictEqual(
        result.lessons
          .filter(({ date, start }) => date === "2026-11-02" && start === maEStart)
          .map(({ id, courseId, teacherIds, roomIds }) => ({
            courseId,
            teacherIds,
            roomIds,
            entries: result.links
              .find((link) => link.id === id)
              ?.refs.map((ref) => (ref._tag === "Entry" ? ref.ids : [])),
          }))
          .toSorted(byCourse),
        lessons
          .map(({ courseId, teachers, rooms, entries }) => ({
            courseId,
            teacherIds: teachers.map((id) => ImportIds.teacher(school, id)).toSorted(),
            roomIds: rooms.map((id) => ImportIds.room(school, id)).toSorted(),
            entries,
          }))
          .toSorted(byCourse),
      );
    }),
  );

  // Only the nightly run creates courses, so only it decides that a family has parallel groups.
  it.effect.each([
    {
      name: "keeps parallel groups' courses in a daytime run whose reads show no parallel meeting",
      // Monday's first group is cancelled now, so no two groups meet as planned in the window.
      night: withSecondMaE(undefined),
      day: withSecondMaE("first"),
      courses: ["MA-E/12/LB", "MA-E/12/LC"],
    },
    {
      name: "keeps a family's course in a daytime run that first shows its parallel groups",
      night: TinySchool.corpus,
      day: withSecondMaE(undefined),
      courses: ["MA-E/12"],
    },
    {
      // The next night gives the other group its course of that day.
      name: "keeps a lesson cancelled in a daytime run that first shows another group in its slot",
      night: TinySchool.corpus,
      day: withSecondMaE("first"),
      courses: ["MA-E/12"],
      cancelled: true,
      unattributed: [{ date: "2026-11-02", ids: [9001] }],
    },
  ])("$name", ({ night, day, courses, cancelled = false, unattributed = [] }) =>
    Effect.gen(function* () {
      const nightly = yield* ImportTesting.naive(night);
      const previous = SchoolImport.apply(SchoolImport.empty, nightly.result);

      const { result } = yield* ImportTesting.naive(day, {
        previous,
        nightly: false,
        now: ImportTesting.noon,
      });

      assert.deepStrictEqual(
        {
          courses: Arr.dedupe(
            result.lessons
              .filter(({ date, start }) => date === "2026-11-02" && start === maEStart)
              .map(({ courseId }) => courseId),
          ).toSorted(),
          cancelled: result.lessons.some(
            ({ courseId, date, status }) =>
              courseId === course("MA-E/12") && date === "2026-11-02" && status === "Cancelled",
          ),
          unattributed: result.unattributed.filter(({ date }) => date === "2026-11-02"),
        },
        { courses: courses.map(course).toSorted(), cancelled, unattributed },
      );
    }),
  );

  // `ZZ` is a teacher the directory lacks, whose name the import drops.
  it.effect.each([
    {
      name: "LC, LB instead",
      now: "LB",
      text: "Vertretung",
      is: ["Substitution", "Vertretung", 1],
    },
    { name: "LC, a stranger instead", now: "ZZ", text: "", is: ["Substitution", "", 0] },
    { name: "LC, nobody instead", now: "", text: "", is: ["Other", "", 0] },
    { name: "LC, and the class works alone", now: "", text: "EVA", is: ["Other", "EVA", 0] },
    {
      name: "LC, a Vertretung by nobody",
      now: "",
      text: "vertretung ",
      is: ["Other", undefined, 0],
    },
    {
      name: "LC, and the class is free",
      now: "",
      text: "Freisetzung",
      is: ["Released", "Freisetzung", 0],
    },
    {
      name: "nobody, and the class is free",
      now: "LC",
      text: "Freisetzung",
      is: ["Released", "Freisetzung", 1],
    },
  ])("names what changed when a lesson loses $name", ({ now, text, is }) =>
    Effect.gen(function* () {
      const { result } = yield* ImportTesting.naive(
        planted(TinySchool.corpus, entriesOf(112), (body) => {
          const entry = object(list(dayOf(body, "2026-11-02").gridEntries)[0]);
          const position = object(list(entry.position1)[0]);
          const planned = object(position.current);

          entry.status = "CHANGED";
          entry.substitutionText = text;

          if (now === "LC") return;

          position.removed = planned;
          position.current = now === "" ? null : { ...planned, shortName: now, status: "ADDED" };
        }),
      );

      const lesson = result.lessons.find(
        ({ courseId, date, start }) =>
          courseId === course("MA-E/12") && date === "2026-11-02" && start === maEStart,
      );

      assert.deepStrictEqual(
        [lesson?.change?.kind, lesson?.change?.text, lesson?.teacherIds.length],
        is,
      );
      assert.strictEqual(lesson?.change?.previousTeacherIds.length, now === "LC" ? 0 : 1);
    }),
  );

  it.effect.each<{
    readonly name: string;
    readonly text?: string | null;
    readonly note?: string | null;
    readonly status?: string;
    readonly marked?: true;
  }>([
    { name: "nothing" },
    { name: "an empty text", text: "", note: "" },
    { name: "spaces and a dash", text: " \u2013 ", note: "-" },
    { name: "the teacher's short name", text: "lc" },
    { name: "the lesson's room, where somebody may wait", text: "(LC, R103)", marked: true },
    { name: "a stock phrase, which shows", text: " entfall " },
    { name: "the same stock phrase twice", text: "Entfall", note: "Entfall" },
    { name: "words of its own", text: "Arbeitsblätter liegen im Raum", marked: true },
    { name: "a stock phrase with a name, which doesn't show", text: "Aufgaben LC", marked: true },
    { name: "another teacher's short name", text: "LB", marked: true },
    { name: "a note for everyone", text: "Entfall", note: "Aufgaben in IServ", marked: true },
    { name: "a note beside a lesson as planned", note: "Aufgaben in IServ", status: "REGULAR" },
  ])(
    "marks a lesson beside which the school wrote more than shows, given $name",
    ({ text = null, note = null, status = "CANCELLED", marked }) =>
      Effect.gen(function* () {
        const { result } = yield* ImportTesting.naive(
          planted(TinySchool.corpus, entriesOf(112), (body) => {
            const entry = object(list(dayOf(body, "2026-11-02").gridEntries)[0]);

            entry.status = status;
            entry.substitutionText = text;
            entry.notesAll = note;
          }),
        );

        assert.deepStrictEqual(
          result.lessons.flatMap(({ courseId, date, start, hasOtherText }) =>
            date === "2026-11-02" && start === maEStart ? [[courseId, hasOtherText]] : [],
          ),
          [[course("MA-E/12"), marked]],
        );
      }),
  );

  // Two teachers' rows of one lesson, of which the text of one can show.
  it.effect.each([
    { texts: ["", "Aufgaben"], shown: "Aufgaben", marked: undefined },
    { texts: ["Entfall", "entfall "], shown: "Entfall", marked: undefined },
    { texts: ["Entfall", "Aufgaben"], shown: "Entfall", marked: true },
    { texts: ["Arbeitsblätter liegen im Raum", "Entfall"], shown: "Entfall", marked: true },
    // Each row's own teacher.
    { texts: ["LC", "LB"], shown: undefined, marked: undefined },
    { texts: ["LC", "Entfall"], shown: "Entfall", marked: undefined },
  ])("shows $shown of a lesson's rows with $texts", ({ texts, shown, marked }) =>
    Effect.gen(function* () {
      const { result } = yield* ImportTesting.naive(
        planted(withSecondMaE(undefined), entriesOf(112), (body) => {
          const entries = list(dayOf(body, "2026-11-02").gridEntries).map(object);

          for (const [index, entry] of [entries[0], entries.at(-1)].entries()) {
            if (entry === undefined) continue;

            entry.status = "CANCELLED";
            entry.substitutionText = texts[index] ?? null;
          }
        }),
      );

      assert.deepStrictEqual(
        result.lessons.flatMap(({ date, start, change, hasOtherText }) =>
          date === "2026-11-02" && start === maEStart ? [[change?.text, hasOtherText]] : [],
        ),
        [[shown, marked]],
      );
    }),
  );

  // A course its students choose is offered as a choice of its own, one their classes join as
  // required: IGS's events, entries without a subject under no teacher or several. An outing, under
  // one teacher, is a lesson of that teacher's course.
  const joint = { classes: [111, 112], gradeLevels: [11, 12], lasting: false, joined: false };

  it.effect.each([
    {
      name: "makes a Kopplung's entry, which each class's view shows, one lesson of one course",
      shownBy112: true,
      subject: true,
      teachers: ["LF"],
      courses: { "INF/11.1+12": joint },
    },
    {
      name: "reads and offers a Kopplung for each of its classes, whichever views show it",
      shownBy112: false,
      subject: true,
      teachers: ["LF"],
      courses: { "INF/11.1+12": joint },
    },
    {
      name: "makes an event, which each class's view shows, one lesson its classes join",
      shownBy112: true,
      subject: false,
      teachers: ["LF", "LE"],
      courses: { "?/11.1+12": { ...joint, joined: true } },
    },
    {
      name: "makes an event without a teacher one lesson its classes join",
      shownBy112: true,
      subject: false,
      teachers: [],
      courses: { "?/11.1+12": { ...joint, joined: true } },
    },
    {
      name: "files one teacher's outing under the course that teacher teaches its classes",
      shownBy112: true,
      subject: false,
      teachers: ["LF"],
      courses: { "INF/11.1+12": joint },
    },
    {
      name: "makes an outing a course of its own when its teacher teaches its classes nothing",
      shownBy112: true,
      subject: false,
      teachers: ["LE"],
      courses: { "?/11.1+12/LE": joint },
    },
    {
      name: "files an outing under the course its classes join, when the profile says they join it",
      shownBy112: true,
      subject: false,
      teachers: ["LF"],
      infJoined: true,
      courses: { "INF/11.1+12": { ...joint, joined: true } },
    },
  ])("$name", ({ shownBy112, subject, teachers, infJoined, courses }) =>
    Effect.gen(function* () {
      // As WebUntis shows the joint `INF` lesson: each class's view lists the other class only.
      const kopplung = [
        { view: 111, other: "12", shown: true },
        { view: 112, other: "11.1", shown: shownBy112 },
      ].reduce(
        (corpus, { view, other, shown }) =>
          planted(corpus, entriesOf(view), (body) => {
            const inf = object(
              list(dayOf(body, "2026-11-11").gridEntries).find((each) =>
                list(object(each).ids).includes(1212),
              ),
            );

            inf.position4 = list(inf.position4).filter(
              (each) => object(object(each).current).shortName === other,
            );

            if (!subject) inf.position2 = null;

            const [lf] = list(inf.position1);

            inf.position1 = teachers.map((shortName) => {
              const each = object(structuredClone(lf ?? null));

              object(each.current).shortName = shortName;

              return each;
            });

            // In no week, so only the other class's view names this class.
            const isInf = (each: Policy.Json) =>
              object(object(list(object(each).position2)[0]).current).shortName === "INF";

            for (const day of list(body.days).map(object)) {
              if (!shown) day.gridEntries = list(day.gridEntries).filter((each) => !isInf(each));
            }
          }),
        TinySchool.corpus,
      );

      // A profile under which every `INF` entry is one its classes join.
      const profile: SchoolProfile.SchoolProfile = {
        ...TinySchool.profile,
        entryKind: (entry) =>
          infJoined === true && Option.contains(entry.subject, "INF")
            ? "Joined"
            : TinySchool.profile.entryKind(entry),
      };

      const night = yield* ImportTesting.naive(kopplung, { profile });
      const planned = yield* ImportTesting.naive(TinySchool.corpus, { profile });
      const known = SchoolImport.apply(SchoolImport.empty, planned.result);

      // The same entered by day, and as the night after it reads the week.
      const byDay = yield* ImportTesting.naive(kopplung, {
        profile,
        previous: known,
        nightly: false,
        now: ImportTesting.noon,
      });

      const nightAfter = yield* ImportTesting.naive(kopplung, { profile, previous: known });

      // Per course: its lessons of that Wednesday by the entries they claim, the class views it
      // is read from, and who it is offered to. A grade-12 student has no class to name.
      const filedIn = (result: SchoolImport.ImportResult) => {
        const linksOf = (id: string) => result.links.find((link) => link.id === id)?.refs ?? [];

        return Object.keys(courses).map((key) => {
          const id = course(key);

          return {
            lessons: result.lessons
              .filter(({ courseId, date }) => courseId === id && date === "2026-11-11")
              .map((lesson) =>
                linksOf(lesson.id).map((ref) => (ref._tag === "Entry" ? ref.ids : [])),
              ),
            classes: linksOf(id).map((ref) => (ref._tag === "Resource" ? ref.id : 0)),
            offerings: result.offerings
              .filter(({ courseId }) => courseId === id)
              .map(({ gradeLevels, classIds, groupKey }) => ({ gradeLevels, classIds, groupKey })),
          };
        });
      };

      const expected = Object.entries(courses).map(
        ([key, { classes, gradeLevels, lasting, joined }]) => ({
          lessons: [[[1212, 1213]]],
          classes,
          offerings: [
            {
              gradeLevels,
              classIds: lasting === true ? [ImportIds.schoolClass(year, "11.1")] : [],
              groupKey: joined === true ? undefined : SchoolImport.ownGroup(course(key)),
            },
          ],
        }),
      );

      assert.deepStrictEqual(filedIn(night.result), expected);
      assert.deepStrictEqual(byDay.result.unattributed, []);

      assert.deepStrictEqual(
        filedIn(SchoolImport.apply(known, byDay.result)),
        filedIn(SchoolImport.apply(known, nightAfter.result)),
      );
    }),
  );

  // An outing at the end of a term often comes after its course's last lesson.
  it.effect(
    "keeps an outing under its teacher's course once that course's lessons left the window",
    () =>
      Effect.gen(function* () {
        // `INF`'s Kopplung entry of 11 November as an outing, and without `INF`'s other entries
        // unless `withCourse`.
        const outingOfInf = (withCourse: boolean) =>
          [111, 112].reduce(
            (corpus, view) =>
              planted(corpus, entriesOf(view), (body) => {
                for (const day of list(body.days).map(object)) {
                  day.gridEntries = list(day.gridEntries).filter((each) => {
                    const entry = object(each);

                    const inf =
                      object(object(list(entry.position2)[0]).current).shortName === "INF";

                    if (day.date === "2026-11-11" && list(entry.ids).includes(1212)) {
                      entry.position2 = null;

                      return true;
                    }

                    return withCourse || !inf;
                  });
                }
              }),
            TinySchool.corpus,
          );

        // The course of the lesson that claims the outing's entry.
        const filed = (result: SchoolImport.ImportResult) => {
          const claims = result.links.find(({ refs }) =>
            refs.some(
              (ref) => ref._tag === "Entry" && ref.date === "2026-11-11" && ref.ids.includes(1212),
            ),
          );

          return result.lessons.find(({ id }) => id === claims?.id)?.courseId;
        };

        const first = yield* ImportTesting.naive(outingOfInf(true));

        const previous = SchoolImport.apply(SchoolImport.empty, first.result);
        const { result } = yield* ImportTesting.naive(outingOfInf(false), { previous });
        const inf = course("INF/11.1+12");

        // The outing has no subject, which its course keeps.
        const named = ({ courses }: SchoolImport.ImportResult) =>
          courses.find(({ id }) => id === inf);

        assert.deepStrictEqual([filed(first.result), filed(result)], [inf, inf]);
        assert.isDefined(named(previous)?.subjectId);
        assert.deepStrictEqual(named(SchoolImport.apply(previous, result)), named(previous));
      }),
  );

  // `LE`'s group has its own outing, though its teacher gave `LC`'s group a lesson, which stays in
  // that group's course too.
  it.effect("takes an outing to its teacher's course alone, whichever entry comes first", () =>
    Effect.gen(function* () {
      const extra = { start: "2026-11-02T14:00", end: "2026-11-02T14:45" };

      /** Both groups each Monday, an extra lesson under `teacher`, and `outings` of `LE`'s. */
      const plan = (teacher: string, outings: boolean, extraFirst = false) =>
        planted(TinySchool.corpus, entriesOf(112), (body) => {
          const copy = (from: Policy.Json | undefined, id: number, by: string) => {
            const entry = object(structuredClone(from ?? null));

            entry.ids = [id];
            object(object(list(entry.position1)[0]).current).shortName = by;

            return entry;
          };

          for (const [index, date] of ["2026-11-02", "2026-11-09"].entries()) {
            const day = dayOf(body, date);
            const [lc] = list(day.gridEntries);

            day.gridEntries = [...list(day.gridEntries), copy(lc, 9101 + index, "LE")];
          }

          const monday = dayOf(body, "2026-11-02");
          const thursday = dayOf(body, "2026-11-05");
          const lesson = copy(list(monday.gridEntries)[0], 9500, teacher);
          const outing = copy(lesson, 9600, "LE");

          lesson.duration = extra;
          outing.position2 = null;
          monday.gridEntries = extraFirst
            ? [lesson, ...list(monday.gridEntries)]
            : [...list(monday.gridEntries), lesson];

          if (outings) thursday.gridEntries = [...list(thursday.gridEntries), outing];
        });

      const night = yield* ImportTesting.naive(plan("LC", false));
      const previous = SchoolImport.apply(SchoolImport.empty, night.result);

      const coursesOn = (extraFirst: boolean) =>
        Effect.map(
          ImportTesting.naive(plan("LE", true, extraFirst), { previous }),
          ({ result }) => ({
            extra: result.lessons
              .filter(({ date, start }) => date === "2026-11-02" && start === 50_400_000)
              .map(({ courseId }) => courseId)
              .toSorted(),
            outing: result.lessons
              .filter(({ date, start }) => date === "2026-11-05" && start === maEStart)
              .map(({ courseId }) => courseId),
          }),
        );

      const expected = {
        extra: [course("MA-E/12/LE"), course("MA-E/12/LC")].toSorted(),
        outing: [course("MA-E/12/LE")],
      };

      assert.deepStrictEqual(
        [yield* coursesOn(true), yield* coursesOn(false)],
        [expected, expected],
      );
    }),
  );

  /** `12`'s `MA-E` each Monday, 11:30, under `LC` or `teacher`, beside a second group under `LB`. */
  const twoGroups = (
    teacher = "LC",
    change: (body: NamedSchoolTesting.Mutable) => void = () => {},
  ) =>
    planted(TinySchool.corpus, entriesOf(112), (body) => {
      for (const [index, { start }] of [thisWeek, nextWeek, ...laterWeeks].entries()) {
        const day = dayOf(body, start);
        const first = object(list(day.gridEntries)[0]);
        const second = object(structuredClone(first));

        second.ids = [9101 + index];
        object(object(list(second.position1)[0]).current).shortName = "LB";
        object(object(list(first.position1)[0]).current).shortName = teacher;
        day.gridEntries = [...list(day.gridEntries), second];
      }

      change(body);
    });

  /** The exam of `MA-E` under `teacher` on `date`, 11:30. */
  const withExam = (corpus: Corpus.Corpus, date: string, teacher: string) =>
    planted(corpus, RecordedWebUntis.paths.exams(10), (body) => {
      const exam = object(list(body.exams)[0]);

      exam.examStart = `${date}T11:30`;
      exam.examEnd = `${date}T12:50`;
      object(list(exam.teachers)[0]).shortName = teacher;
    });

  /** The invented school as an import reads it that asks WebUntis for its list of exams. */
  const listing = { ...TinySchool.profile, readsExams: true };

  // A daytime run that finds no course for an exam would delete it at once.
  it.effect.each([
    {
      name: "beside its course's cancelled lesson, under another teacher",
      night: withExam(TinySchool.corpus, "2026-11-02", "LB"),
      day: withExam(
        planted(TinySchool.corpus, entriesOf(112), (body) => {
          object(list(dayOf(body, "2026-11-02").gridEntries)[0]).status = "CANCELLED";
        }),
        "2026-11-02",
        "LB",
      ),
      exam: "MA-E/12",
    },
    {
      name: "under the new teacher of its group",
      night: twoGroups(),
      day: withExam(twoGroups("LD"), "2026-11-05", "LD"),
      exam: "MA-E/12/LC",
    },
    {
      name: "under a teacher the import can't place",
      night: twoGroups(),
      day: withExam(twoGroups(), "2026-11-05", "LE"),
      exam: "MA-E/12/LC",
    },
    {
      name: "of a split course under a teacher the import can't place",
      first: TinySchool.corpus,
      night: twoGroups(),
      day: withExam(twoGroups(), "2026-11-05", "LE"),
      exam: "MA-E/12/LC",
    },
  ])("keeps an exam of the list in its course by day $name", ({ first, night, day, exam }) =>
    Effect.gen(function* () {
      const store = (corpus: Corpus.Corpus, previous: SchoolImport.ImportResult) =>
        Effect.map(ImportTesting.naive(corpus, { previous, profile: listing }), ({ result }) =>
          SchoolImport.apply(previous, result),
        );

      const whole =
        first === undefined ? SchoolImport.empty : yield* store(first, SchoolImport.empty);

      const previous = yield* store(night, whole);

      const { result } = yield* ImportTesting.naive(day, {
        previous,
        profile: listing,
        nightly: false,
        now: ImportTesting.noon,
      });

      const [before, after] = [previous, result].map(({ exams }) =>
        exams.map(({ id, courseId }) => `${id} ${courseId}`).toSorted(),
      );

      assert.isTrue(before?.some((each) => each.endsWith(course(exam))));
      assert.deepStrictEqual(after, before);
    }),
  );

  describe("an exam's entry", () => {
    /** Both groups of `MA-E`, of which only `LC`'s writes, and `change` to its entry of the exam. */
    const written = (
      change: (entry: NamedSchoolTesting.Mutable, day: NamedSchoolTesting.Mutable) => void,
    ) =>
      twoGroups("LC", (body) => {
        const day = dayOf(body, "2026-11-09");
        const [first, second] = list(day.gridEntries);

        Object.assign(object(second), {
          type: "NORMAL_TEACHING_PERIOD",
          texts: [],
          lessonInfo: null,
        });

        change(object(first), day);
      });

    const examsOf = ({ exams }: SchoolImport.ImportResult) =>
      exams.map(({ courseId, start, end }) => ({ courseId, start, end }));

    const lc = { courseId: course("MA-E/12/LC"), start: maEStart, end: 46_200_000 };

    const nights = Effect.fnUntraced(function* (
      ...corpora: ReadonlyArray<ReturnType<typeof written>>
    ) {
      let previous = SchoolImport.empty;
      const results: Array<SchoolImport.ImportResult> = [];

      for (const corpus of corpora) {
        const { result } = yield* ImportTesting.naive(corpus, { previous });

        results.push(result);
        previous = SchoolImport.apply(previous, result);
      }

      return results;
    });

    // `INF` is one entry in the views of `11.1` and `12`, and each view has its own note.
    it.effect("of two classes is a resit when either class's view calls it one", () =>
      Effect.gen(function* () {
        const inf = (...notes: readonly [string, string]) =>
          [111, 112].reduce(
            (corpus, view, index) =>
              planted(corpus, entriesOf(view), (body) => {
                for (const entry of list(dayOf(body, "2026-11-11").gridEntries).map(object)) {
                  if (!list(entry.ids).includes(1212)) continue;

                  Object.assign(entry, { type: "EXAM", lessonInfo: notes[index] ?? "" });
                }
              }),
            TinySchool.corpus,
          );

        const [both, one, other] = yield* Effect.forEach(
          [inf("Klausur", "Klausur"), inf("Nachtermin", "Klausur"), inf("Klausur", "Nachtermin")],
          (corpus) =>
            Effect.map(
              ImportTesting.naive(corpus),
              ({ result }) =>
                result.exams.filter(({ courseId }) => courseId === course("INF/11.1+12")).length,
            ),
          { concurrency: 1 },
        );

        assert.deepStrictEqual([both, one, other], [1, 0, 0]);
      }),
    );

    /** `entry` under the name of `teacher`, as its supervisor's. */
    const under = (entry: NamedSchoolTesting.Mutable, teacher: string) => {
      object(object(list(entry.position1)[0]).current).shortName = teacher;
    };

    /** A copy of the exam's entry as the ordinary lesson WebUntis may leave beside it. */
    const lessonOf = (entry: NamedSchoolTesting.Mutable) =>
      Object.assign(object(structuredClone(entry)), {
        type: "NORMAL_TEACHING_PERIOD",
        texts: [],
        lessonInfo: null,
      });

    // LE has no lesson of the course.
    it.effect("under a supervisor's name is only a lesson, of the group whose number it has", () =>
      Effect.gen(function* () {
        const supervised = written((entry, day) => {
          under(entry, "LE");
          day.gridEntries = [entry];
        });

        const [usual, first, second] = yield* nights(
          written(() => {}),
          supervised,
          supervised,
        );

        const then = (result = SchoolImport.empty) =>
          result.lessons.some(
            ({ courseId, date, start }) =>
              courseId === lc.courseId && date === "2026-11-09" && start === lc.start,
          );

        assert.deepStrictEqual(
          [usual, first, second].map((result = SchoolImport.empty) => [
            examsOf(result),
            result.supervisedExams,
            then(result),
          ]),
          [
            [[lc], 0, true],
            [[], 1, true],
            [[], 1, true],
          ],
        );
      }),
    );

    it.effect.each([
      {
        name: "one of the two who teach the course together",
        change: (entry: NamedSchoolTesting.Mutable) => {
          if (entry.type === "EXAM") return true;

          const [teacher] = list(entry.position1);
          const second = object(structuredClone(teacher ?? null));

          object(second.current).shortName = "LB";
          entry.position1 = [...list(entry.position1), second];

          return true;
        },
      },
      {
        name: "somebody whose course has no other lesson",
        change: (entry: NamedSchoolTesting.Mutable) => entry.type === "EXAM",
      },
    ])("shows from the first night under the name of $name", ({ change }) =>
      Effect.gen(function* () {
        const corpus = planted(TinySchool.corpus, entriesOf(112), (body) => {
          for (const day of list(body.days).map(object)) {
            day.gridEntries = list(day.gridEntries).filter((entry) => {
              const { position2 } = object(entry);
              const { shortName } = object(object(list(position2)[0]).current);

              return shortName !== "MA-E" || change(object(entry));
            });
          }
        });

        const results = yield* nights(corpus, corpus, corpus);

        assert.deepStrictEqual(
          results.map(({ exams, supervisedExams }) => [exams.length > 0, supervisedExams]),
          [
            [true, 0],
            [true, 0],
            [true, 0],
          ],
        );
      }),
    );

    // The week before holidays, whose other weeks have no lesson of the course left to say who teaches it.
    it.effect("stays the course's when it is the only lesson left ahead", () =>
      Effect.gen(function* () {
        const [night] = yield* nights(written(() => {}));

        const alone = twoGroups("LC", (body) => {
          const exam = dayOf(body, "2026-11-09");

          for (const day of list(body.days).map(object)) if (day !== exam) day.gridEntries = [];
        });

        // What a run sees of the last checkpoint: nothing before today.
        const before = SchoolImport.ahead(
          SchoolImport.apply(SchoolImport.empty, night ?? SchoolImport.empty),
          "2026-11-09",
        );

        const run = (previous: SchoolImport.ImportResult) =>
          Effect.map(ImportTesting.naive(alone, { previous }), ({ result }) =>
            examsOf(result).filter(({ courseId }) => courseId === lc.courseId),
          );

        assert.deepStrictEqual(
          [
            yield* run(before),
            yield* run({
              ...before,
              filings: before.filings.filter(({ group }) => !group.endsWith("/LC")),
            }),
          ],
          [[lc], []],
        );
      }),
    );

    it.effect("is one exam when it stands there in two halves", () =>
      Effect.gen(function* () {
        const halves = written((entry, day) => {
          const rest = object(structuredClone(entry));

          rest.duration = { start: "2026-11-09T13:00", end: "2026-11-09T14:00" };
          day.gridEntries = [rest, ...list(day.gridEntries)];
        });

        const results = yield* nights(halves);

        assert.deepStrictEqual(results.map(examsOf), [[{ ...lc, end: 50_400_000 }]]);
      }),
    );

    // Its day's lessons are unsure, as one may be that entry's.
    it.effect("is no evidence against another on a day with an entry of no known course", () =>
      Effect.gen(function* () {
        const [night] = yield* nights(written(() => {}));

        const { result } = yield* ImportTesting.naive(
          written((entry, day) => {
            const unknown = lessonOf(entry);

            unknown.ids = [9900];
            object(object(list(unknown.position2)[0]).current).shortName = "NEU";
            day.gridEntries = [unknown];
          }),
          { previous: SchoolImport.apply(SchoolImport.empty, night ?? SchoolImport.empty) },
        );

        const sure = (date: string) => SchoolImport.deletes(result, "exams", date);

        assert.deepStrictEqual(["2026-11-09", "2026-11-10"].map(sure), [false, true]);
      }),
    );

    it.effect("counts outside the day's grid too", () =>
      Effect.gen(function* () {
        const outside = written((entry, day) => {
          day.dayEntries = [entry];
          day.gridEntries = list(day.gridEntries).slice(1);
        });

        const results = yield* nights(outside);

        assert.deepStrictEqual(results.map(examsOf), [[lc]]);
      }),
    );

    // By day LB's lessons stand in the course LC's have, so their numbers say LC. That course goes on with both.
    it.effect(
      "of a group that came by day is that group's at night, though both write at once",
      () =>
        Effect.gen(function* () {
          const both = twoGroups();

          const alone = twoGroups("LC", (body) => {
            for (const { start } of [thisWeek, nextWeek, ...laterWeeks]) {
              const day = dayOf(body, start);

              day.gridEntries = list(day.gridEntries).slice(0, -1);
            }
          });

          const [night] = yield* nights(alone);
          const before = SchoolImport.apply(SchoolImport.empty, night ?? SchoolImport.empty);

          const byDay = yield* ImportTesting.naive(both, {
            previous: before,
            nightly: false,
            now: ImportTesting.noon,
          });

          const { result } = yield* ImportTesting.naive(both, {
            previous: SchoolImport.apply(before, byDay.result),
          });

          assert.deepStrictEqual(
            new Set(examsOf(result).map(({ courseId }) => courseId)),
            new Set([course("MA-E/12"), course("MA-E/12/LB"), course("MA-E/12/LC")]),
          );
        }),
    );

    it.effect("counts beside its lesson's own entry of the same number, in one part or two", () =>
      Effect.gen(function* () {
        const besides = written((entry, day) => {
          const lesson = object(structuredClone(entry));
          const rest = object(structuredClone(entry));

          Object.assign(lesson, { type: "NORMAL_TEACHING_PERIOD", texts: [], lessonInfo: null });
          rest.duration = { start: "2026-11-09T12:50", end: "2026-11-09T14:00" };
          day.gridEntries = [lesson, ...list(day.gridEntries), rest];
        });

        const results = yield* nights(besides);

        assert.deepStrictEqual(results.map(examsOf), [[{ ...lc, end: 50_400_000 }]]);
      }),
    );
  });

  // Physics has its own lesson on Tuesdays, under LD, so nothing but the entry says that it writes too.
  it.effect("gives every course an exam's entry names its exam and that lesson", () =>
    Effect.gen(function* () {
      const school = planted(TinySchool.corpus, entriesOf(112), (body) => {
        for (const entry of list(body.days).flatMap((day) => list(object(day).gridEntries))) {
          const { position1, position2 } = object(entry);

          if (object(object(list(position2)[0]).current).shortName === "PH") {
            object(object(list(position1)[0]).current).shortName = "LD";
          }
        }
      });

      const night = yield* ImportTesting.naive(school);
      const previous = SchoolImport.apply(SchoolImport.empty, night.result);

      const together = planted(school, entriesOf(112), (body) => {
        const [first] = list(dayOf(body, "2026-11-09").gridEntries);
        const { position2 } = object(first);
        const physics = object(structuredClone(list(position2)[0] ?? null));

        object(physics.current).shortName = "PH";
        object(first).position2 = [...list(position2), physics];
      });

      const { result } = yield* ImportTesting.naive(together, { previous });
      const courses = [course("MA-E/12"), course("PH/12")].toSorted();

      const at = ({ date, start }: { readonly date: string; readonly start: number }) =>
        date === "2026-11-09" && start === maEStart;

      assert.deepStrictEqual(
        [
          result.exams
            .map(({ courseId, date, kind }) => ({ courseId, date, kind }))
            .toSorted((a, b) => a.courseId.localeCompare(b.courseId)),
          result.lessons
            .filter(at)
            .map(({ courseId }) => courseId)
            .toSorted(),
          result.unattributed,
          // One entry of WebUntis's, whoever writes.
          result.writtenBeside?.rows,
        ],
        [
          courses.map((courseId) => ({ courseId, date: "2026-11-09", kind: "Klausur" })),
          courses,
          [],
          night.result.writtenBeside?.rows,
        ],
      );
    }),
  );

  it.effect(
    "shows the outing of an added lesson's teacher in the course that shows the lesson",
    () =>
      Effect.gen(function* () {
        const whole = yield* ImportTesting.naive(TinySchool.corpus);
        const first = SchoolImport.apply(SchoolImport.empty, whole.result);
        const split = yield* ImportTesting.naive(twoGroups(), { previous: first });

        const { result } = yield* ImportTesting.naive(
          twoGroups("LC", (body) => {
            const lesson = object(structuredClone(list(dayOf(body, "2026-11-16").gridEntries)[0]));

            lesson.ids = [9500];
            lesson.status = "ADDITIONAL";
            lesson.duration = { start: "2026-11-16T14:00", end: "2026-11-16T14:45" };
            object(object(list(lesson.position1)[0]).current).shortName = "LE";

            const outing = object(structuredClone(lesson));

            outing.ids = [9600];
            outing.status = "REGULAR";
            outing.position2 = null;

            for (const [date, entry] of [
              ["2026-11-16", lesson],
              ["2026-11-19", outing],
            ] as const) {
              dayOf(body, date).gridEntries = [...list(dayOf(body, date).gridEntries), entry];
            }
          }),
          { previous: SchoolImport.apply(first, split.result) },
        );

        const coursesOn = (date: string) =>
          result.lessons
            .filter((each) => each.date === date && each.start === 50_400_000)
            .map(({ courseId }) => courseId)
            .toSorted();

        const both = [course("MA-E/12"), course("MA-E/12/LE")].toSorted();

        assert.deepStrictEqual([coursesOn("2026-11-16"), coursesOn("2026-11-19")], [both, both]);
      }),
  );

  it.effect("leaves an entry of a course it doesn't know out of a daytime run", () =>
    Effect.gen(function* () {
      const nightly = yield* ImportTesting.naive(TinySchool.corpus);
      const de = course("DE/11.1");
      const known = SchoolImport.apply(SchoolImport.empty, nightly.result);

      const { result } = yield* ImportTesting.naive(TinySchool.corpus, {
        previous: { ...known, courses: known.courses.filter(({ id }) => id !== de) },
        nightly: false,
        now: ImportTesting.noon,
      });

      const knownIds = new Set(known.courses.map(({ id }) => id));

      assert.deepStrictEqual(
        {
          lessons: result.lessons.filter(({ courseId }) => courseId === de).length,
          unknownCourses: result.courses.filter(({ id }) => !knownIds.has(id)).length,
          offerings: result.offerings.length,
          unattributed: result.unattributed.filter(({ date }) => date <= "2026-11-08"),
          // A lesson missing on Monday may be that entry, so Monday deletes none.
          deletesMonday: SchoolImport.deletes(result, "lessons", "2026-11-02"),
          deletesTuesday: SchoolImport.deletes(result, "lessons", "2026-11-03"),
        },
        {
          lessons: 0,
          unknownCourses: 0,
          offerings: 0,
          unattributed: [
            { date: "2026-11-02", ids: [1100] },
            { date: "2026-11-04", ids: [1114] },
          ],
          deletesMonday: false,
          deletesTuesday: true,
        },
      );
    }),
  );

  it.effect("reads only the classes of the profile's grade levels", () =>
    Effect.gen(function* () {
      const corpus = planted(TinySchool.corpus, classes, (body) => {
        const display = { id: 108, shortName: "8.2", longName: "8.2", displayName: "8.2" };

        body.classes = [
          ...list(body.classes),
          { class: display, classTeacher1: null, classTeacher2: null, department: null },
        ];
      });

      const { result, log } = yield* ImportTesting.naive(corpus);

      // Its view isn't in the recording, so a read of it would fail and leave the week uncovered.
      assert.deepStrictEqual(log.notCaptured, []);
      assert.deepStrictEqual(lessonCovers(result)[0], thisWeek);
      assert.isFalse(result.classes.some(({ name }) => name === "8.2"));
    }),
  );

  it.effect("names a teacher by the long name where it says more than the short one", () =>
    Effect.gen(function* () {
      // LB's long name repeats the short one, LC's is blank, LD's has spaces around it.
      const longNames = new Map<unknown, string>([
        ["LB", "LB"],
        ["LC", " "],
        ["LD", " Dornhecke "],
      ]);

      const corpus = planted(
        TinySchool.corpus,
        RecordedWebUntis.paths.filter(10, "TEACHER"),
        (body) => {
          for (const each of list(body.teachers)) {
            const teacher = object(object(each).teacher);

            teacher.longName = longNames.get(teacher.shortName) ?? teacher.longName ?? null;
          }
        },
      );

      const { result } = yield* ImportTesting.naive(corpus);

      assert.deepStrictEqual(
        result.teachers
          .map(({ shortName, displayName }) => `${shortName}: ${displayName ?? "none"}`)
          .slice(0, 4),
        ["LA: Lehrkraft A", "LB: none", "LC: none", "LD: Dornhecke"],
      );
    }),
  );

  it.effect("keeps a class's lessons while the directory drops it, without reading its view", () =>
    Effect.gen(function* () {
      const before = yield* ImportTesting.naive(TinySchool.corpus);
      const state = SchoolImport.apply(SchoolImport.empty, before.result);
      const { result, log } = yield* ImportTesting.naive(withoutView111, { previous: state });

      const ofClass = (lessons: ReadonlyArray<SchoolImport.ImportedLesson>) =>
        lessons.filter(({ courseId }) => courseId === course("DE/11.1")).length;

      // Its days delete no lesson, Tuesday's included, when it has none.
      assert.deepStrictEqual(
        {
          unlisted: result.unlisted,
          notCaptured: log.notCaptured,
          kept: ofClass(SchoolImport.apply(state, result).lessons),
          deletesItsEmptyTuesday: SchoolImport.deletes(result, "lessons", "2026-11-03"),
        },
        {
          unlisted: [{ id: 111, since: "2026-11-02" }],
          notCaptured: [],
          kept: ofClass(state.lessons),
          deletesItsEmptyTuesday: false,
        },
      );
    }),
  );

  it.effect("keeps holding a dropped class once no link names it any more", () =>
    Effect.gen(function* () {
      const before = yield* ImportTesting.naive(TinySchool.corpus);
      const state = SchoolImport.apply(SchoolImport.empty, before.result);

      // As after a run that rebuilt its courses' links from the other classes' views alone.
      const links = state.links.map((link) => ({
        ...link,
        refs: link.refs.filter((ref) => ref._tag !== "Resource" || ref.id !== 111),
      }));

      const { result } = yield* ImportTesting.naive(withoutClass111, {
        previous: { ...state, links, unlisted: [{ id: 111, since: "2026-11-01" }] },
      });

      assert.deepStrictEqual(
        { unlisted: result.unlisted, covers: lessonCovers(result) },
        { unlisted: [{ id: 111, since: "2026-11-01" }], covers: [] },
      );
    }),
  );

  it.effect("doesn't read a class it knows only from another school year", () =>
    Effect.gen(function* () {
      const before = yield* ImportTesting.naive(TinySchool.corpus);
      const state = SchoolImport.apply(SchoolImport.empty, before.result);
      const lastYear = SchoolYear.Id.make("2025");

      const { result } = yield* ImportTesting.naive(withoutClass111, {
        previous: {
          ...state,
          terms: state.terms.map((term) => ({ ...term, schoolYearId: lastYear })),
          classes: state.classes.map((each) => ({ ...each, schoolYearId: lastYear })),
        },
      });

      assert.deepStrictEqual(result.unlisted, []);
    }),
  );

  it.effect("covers no closure when the holidays are another school year's", () =>
    Effect.gen(function* () {
      const corpus = planted(TinySchool.corpus, RecordedWebUntis.paths.appData, (body) => {
        object(body.currentSchoolYear).id = 11;
      });

      const ofYear = yield* ImportTesting.naive(TinySchool.corpus);
      const other = yield* ImportTesting.naive(corpus);

      const closureCovers = (result: SchoolImport.ImportResult) =>
        result.covers.filter(({ rows }) => rows === "closures").length;

      assert.deepStrictEqual([closureCovers(ofYear.result), closureCovers(other.result)], [1, 0]);
    }),
  );

  it.effect("files a year WebUntis starts in July under the profile's calendar, in its dates", () =>
    Effect.gen(function* () {
      const years = RecordedWebUntis.paths.schoolYears;
      const dateRange = { start: "2026-07-27", end: "2027-07-07" };

      const fromJuly = {
        ...TinySchool.corpus,
        reads: new Map([
          ...TinySchool.corpus.reads,
          [
            years,
            {
              versions: (TinySchool.corpus.reads.get(years)?.versions ?? []).map((version) => ({
                ...version,
                body: [{ id: 10, name: "2026/2027", dateRange }],
              })),
            },
          ],
        ]),
      };

      // An invented second school: its year turns on 20 July, its Halbjahr on 15 February.
      const profile: SchoolProfile.SchoolProfile = {
        ...TinySchool.profile,
        calendar: { start: { month: 7, day: 20 }, secondHalf: { month: 2, day: 15 } },
      };

      const { result } = yield* ImportTesting.naive(fromJuly, { profile });

      assert.deepStrictEqual(
        {
          years: result.schoolYears.map(({ id, start, end }) => ({ id, start, end })),
          terms: result.terms.map(({ id, start, end }) => ({ id, start, end })),
          offeredIn: [...new Set(result.offerings.map(({ termId }) => termId))],
        },
        {
          // The calendar splits the year, and WebUntis's first and last school day bound it.
          years: [{ id: year, ...dateRange }],
          terms: [
            { id: "2026-1", start: "2026-07-27", end: "2027-02-14" },
            { id: "2026-2", start: "2027-02-15", end: "2027-07-07" },
          ],
          offeredIn: ["2026-1"],
        },
      );
    }),
  );
});

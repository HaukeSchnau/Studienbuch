import {
  CivilTime,
  Course,
  type CourseOffering,
  Enrollment,
  Notebook,
  NotebookProfile,
  SchoolClass,
  SchoolYear,
  Subject,
  Term,
} from "@stu/core";
import { assert, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";

import { Onboarding } from "./Onboarding.ts";
import { SubjectChoice } from "./SubjectChoice.ts";

const term = Term.Id.make("winter");

const cls = (id: string, name: string, gradeLevel: number) => ({
  id: SchoolClass.Id.make(id),
  schoolYearId: SchoolYear.Id.make("2026"),
  name,
  gradeLevel,
});

const offering = (
  course: string,
  extra: Partial<
    Pick<CourseOffering.Row, "termId" | "classIds" | "groupKey" | "choiceRequired" | "gradeLevels">
  > = {},
): CourseOffering.Row => ({
  courseId: Course.Id.make(course),
  termId: term,
  gradeLevels: [9],
  classIds: [],
  ...extra,
});

const choices: Onboarding.TermChoices = {
  id: term,
  name: "1. Halbjahr 2026/27",
  classes: [cls("c10", "9.10", 9), cls("c2", "9.2", 9), cls("c11", "11.1", 11)],
  offerings: [
    offering("ma"),
    offering("de"),
    offering("fr", { groupKey: "sprache" }),
    offering("sn", { groupKey: "sprache" }),
    offering("ku", { groupKey: "kunst-musik", choiceRequired: true }),
    offering("mu", { groupKey: "kunst-musik", choiceRequired: true }),
    // Only class 9.2 has Informatik.
    offering("if", { groupKey: "informatik", classIds: [SchoolClass.Id.make("c2")] }),
    offering("ph", { gradeLevels: [11] }),
  ],
  courses: new Map([["fr", { name: "FR2a", subjectId: Subject.Id.make("fr") }]]),
  subjects: new Map([["fr", { name: "Französisch", shortName: "FR" }]]),
  teachers: new Map(),
  settings: {},
  published: true,
  examSubjects: new Map(),
  enrollment: Option.none(),
  previous: Option.none(),
};

const chooser = { termId: term, gradeLevel: 9, classId: SchoolClass.Id.make("c10") };
const ids = (values: Iterable<string>) => [...values].sort();

it("offers the grade levels of the term's courses and classes, and a grade's classes in number order", () => {
  assert.deepStrictEqual(Onboarding.gradeLevels(choices), [9, 11]);
  assert.deepStrictEqual(
    Onboarding.classesOf(choices, 9).map((each) => each.name),
    ["9.2", "9.10"],
  );
});

it("shows the elective groups open to the chooser's class, each named by its subjects", () => {
  const groups = Onboarding.electiveGroups(choices, chooser);

  assert.deepStrictEqual(groups.map(Onboarding.groupLabel), ["Französisch oder sn", "ku oder mu"]);
  assert.deepStrictEqual(
    groups.map((group) => group.required),
    [false, true],
  );
  assert.isTrue(
    Onboarding.electiveGroups(choices, { ...chooser, classId: SchoolClass.Id.make("c2") }).some(
      (group) => group.key === "informatik",
    ),
  );
});

it("names the plan's subjects once each, the chosen ones before the required", () => {
  const [maths, music] = [Subject.Id.make("maths"), Subject.Id.make("music")];

  const plan = {
    ...choices,
    // Both required courses are Mathematik.
    courses: new Map([
      ["ma", { name: "MA1", subjectId: maths }],
      ["de", { name: "MA2", subjectId: maths }],
      ["mu", { name: "MU1", subjectId: music }],
    ]),
    subjects: new Map([
      [maths, { name: "Mathematik", shortName: "MA" }],
      [music, { name: "Musik", shortName: "MU" }],
    ]),
  };

  const names = Onboarding.planSubjects(plan, chooser, new Set([Course.Id.make("mu")])).map(
    (subject) => subject.name,
  );

  assert.deepStrictEqual(names, ["Musik", "Mathematik"]);
});

it("a Jahrgang the dial only passes takes no answers, and turned back to it has its own again", () => {
  const eleven = { classId: "11b", chosen: ["bi", "ku"] };
  const none = { classId: null, chosen: null };

  const passed = Onboarding.turned(new Map(), Option.some(11), eleven, 12);
  const back = Onboarding.turned(passed.given, Option.some(12), none, 11);

  assert.deepStrictEqual([passed.answers, back.answers], [none, eleven]);
});

it("starts the tiles from an earlier choice for the term", () => {
  const earlier = {
    ...choices,
    enrollment: Option.some({
      termId: term,
      gradeLevel: 9,
      classId: SchoolClass.Id.make("c10"),
      courseIds: ["de", "ma", "mu"].map((id) => Course.Id.make(id)),
    }),
  };

  assert.deepStrictEqual(ids(Onboarding.startingChoice(earlier, chooser)), ["mu"]);
});

const ready = (overrides: Partial<Onboarding.Snapshot> = {}): Onboarding.Reading =>
  Onboarding.Reading.Ready({
    snapshot: {
      id: Notebook.Id.make("lena"),
      schoolName: "Demoschule am Wiesengrund",
      profile: { displayName: "Lena", adult: false },
      term: Option.some(choices),
      refused: Option.none(),
      examSubjects: new Map(),
      ...overrides,
    },
  });

const chosen = Option.some({
  ...choices,
  enrollment: Option.some({
    termId: term,
    gradeLevel: 9,
    classId: SchoolClass.Id.make("c10"),
    courseIds: [Course.Id.make("ma")],
  }),
});

it("waits for the first sync before it asks anything", () => {
  assert.strictEqual(Onboarding.next(Onboarding.Reading.Waiting({ school: true })), "waiting");
});

it("asks for the name first, also when the school has no term today", () => {
  assert.strictEqual(Onboarding.next(ready({ profile: {} })), "who");
  assert.strictEqual(Onboarding.next(ready({ profile: {}, term: Option.none() })), "who");
});

it("asks about a Notfallkarte before the name, and never again once passed or named", () => {
  const unnamed = ready({ profile: {} });

  const snapshot = (reading: Onboarding.Reading) =>
    reading._tag === "Ready" ? reading.snapshot : assert.fail("not ready");

  assert.isTrue(Onboarding.asksForCard(snapshot(unnamed), false));
  assert.isFalse(Onboarding.asksForCard(snapshot(unnamed), true));
  // A term's change brings the course step back, not this one.
  assert.isFalse(Onboarding.asksForCard(snapshot(ready()), false));
});

it("lets nobody out with a name but no course choice for today's term", () => {
  assert.strictEqual(Onboarding.next(ready()), "courses");
  assert.strictEqual(Onboarding.next(ready({ term: chosen })), "done");
});

it("needs no course choice without a term, or when the term offers nothing to any grade", () => {
  assert.strictEqual(Onboarding.next(ready({ term: Option.none() })), "done");

  const nothing = Option.some({ ...choices, offerings: [], classes: [] });

  assert.strictEqual(Onboarding.next(ready({ term: nothing })), "done");
});

it("brings the course step back when the server refused the course choice", () => {
  const refused = Option.some({
    clientId: "device",
    mutationId: 3,
    reason: Enrollment.CourseNotOffered.make({ courseId: Course.Id.make("ma") }),
  });

  assert.strictEqual(Onboarding.next(ready({ term: chosen, refused })), "courses");
});

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

it("writes only the answers that changed, both on the first start, a missing age reading as Nein", () => {
  assert.deepStrictEqual(
    [
      Onboarding.profileChange({}, lena, false),
      Onboarding.profileChange({ displayName: "Lena" }, lena, false),
      Onboarding.profileChange({ displayName: "Lena", adult: false }, lena, true),
      Onboarding.profileChange({ displayName: "Lea", adult: true }, lena, true),
    ],
    [
      Option.some({ displayName: lena, adult: false }),
      Option.none(),
      Option.some({ adult: true }),
      Option.some({ displayName: lena }),
    ],
  );
});

it("writes a course choice only where it differs from the term's", () => {
  const stored = {
    termId: term,
    gradeLevel: 9,
    classId: SchoolClass.Id.make("c10"),
    courseIds: ["de", "ma"].map((id) => Course.Id.make(id)),
  };

  const held = { ...choices, enrollment: Option.some(stored) };
  const musik = { ...stored, courseIds: [...stored.courseIds, Course.Id.make("mu")] };
  const otherClass = { ...stored, classId: SchoolClass.Id.make("c2") };

  assert.deepStrictEqual(Onboarding.choiceChange(held, stored), Option.none());
  assert.deepStrictEqual(Onboarding.choiceChange(held, musik), Option.some(musik));
  assert.deepStrictEqual(Onboarding.choiceChange(held, otherClass), Option.some(otherClass));
  assert.deepStrictEqual(Onboarding.choiceChange(choices, stored), Option.some(stored));
});

it("names the required electives a course choice lacks, as after a term change made offline", () => {
  const classOnly = {
    termId: term,
    gradeLevel: 9,
    classId: SchoolClass.Id.make("c10"),
    courseIds: ["de", "ma"].map((id) => Course.Id.make(id)),
  };

  // Französisch is a free choice; Kunst or Musik is required.
  assert.deepStrictEqual(Onboarding.missing(choices, classOnly), ["ku oder mu"]);

  assert.deepStrictEqual(
    Onboarding.missing(choices, { ...classOnly, courseIds: [Course.Id.make("mu")] }),
    [],
  );
});

it("lets a student without a school through to the overview", () => {
  assert.strictEqual(Onboarding.next(Onboarding.Reading.NoSchool()), "done");
});

it("a class answered for another grade level doesn't count for this one, and a lone class needs no answer", () => {
  const earlier = Option.some(SchoolClass.Id.make("c10"));

  // Grade 12 has no class, and grade 11 one, which it takes unasked.
  const twelfth = Onboarding.chooser(choices, 12, earlier);
  const eleventh = Onboarding.chooser(choices, 11, earlier);

  assert.isUndefined(twelfth.classId);
  assert.isTrue(Onboarding.classAnswered(choices, twelfth));
  assert.strictEqual(eleventh.classId, "c11");
  assert.isTrue(Onboarding.classAnswered(choices, eleventh));

  const ninth = Onboarding.chooser(choices, 9, earlier);

  assert.strictEqual(ninth.classId, "c10");
  assert.isTrue(Onboarding.classAnswered(choices, ninth));
  assert.isFalse(Onboarding.classAnswered(choices, Onboarding.chooser(choices, 9, Option.none())));
});

it.each([
  {
    name: "a Jahrgang with one class and required courses only",
    gradeLevel: 11,
    term: choices,
    saves: { classId: SchoolClass.Id.make("c11"), courseIds: [Course.Id.make("ph")] },
  },
  {
    name: "a Jahrgang without a class or a course",
    gradeLevel: 12,
    term: choices,
    saves: { classId: undefined, courseIds: [] },
  },
  { name: "two classes and electives", gradeLevel: 9, term: choices, saves: undefined },
  {
    name: "two classes without an elective",
    gradeLevel: 9,
    term: { ...choices, offerings: [offering("ma")] },
    saves: undefined,
  },
  {
    name: "one free elective",
    gradeLevel: 11,
    term: { ...choices, offerings: [offering("if", { gradeLevels: [11], groupKey: "if" })] },
    saves: undefined,
  },
])("the course step asks only where something is to be chosen: $name", (each) => {
  assert.deepStrictEqual(
    Onboarding.unasked(each.term, each.gradeLevel).pipe(
      Option.flatMap(({ choice }) => choice),
      Option.map(({ classId, courseIds }) => ({ classId, courseIds })),
      Option.getOrUndefined,
    ),
    each.saves,
  );
});

it("greets by name once read, and without one when the read failed", () => {
  const failed = AsyncResult.fail("SqlError");

  for (const [reading, expected] of [
    [AsyncResult.initial(), Option.none()],
    [AsyncResult.initial(true), Option.none()],
    [AsyncResult.success(ready()), Option.some(Option.some("Lena"))],
    [AsyncResult.success(ready({ profile: {} })), Option.some(Option.none())],
    [AsyncResult.success(Onboarding.Reading.Waiting({ school: true })), Option.some(Option.none())],
    [failed, Option.some(Option.none())],
    [
      AsyncResult.fail("SqlError", { previousSuccess: Option.some(AsyncResult.success(ready())) }),
      Option.some(Option.some("Lena")),
    ],
  ] as const) {
    assert.deepStrictEqual(Onboarding.greeting(reading), expected);
  }
});

// The second Halbjahr starts on 1 February 2027 at midnight in Berlin, which is 23:00 UTC.
const summer = Term.Id.make("summer");
const date = Schema.decodeSync(CivilTime.PlainDate);

const halves = (dates: ReadonlyArray<readonly [Term.Id, string, string]>) =>
  dates.map(([id, start, end]) => ({
    id,
    row: {
      schoolYearId: SchoolYear.Id.make("2026"),
      name: id,
      dates: { start: date(start), end: date(end) },
    },
  }));

const winterChoice: Enrollment.Row = {
  termId: term,
  gradeLevel: 9,
  classId: SchoolClass.Id.make("c10"),
  courseIds: ["fr", "ku", "ma"].map((id) => Course.Id.make(id)),
};

const school: Onboarding.SchoolRows = {
  settings: {},
  published: true,
  terms: halves([
    [term, "2026-08-01", "2027-01-31"],
    [summer, "2027-02-01", "2027-07-31"],
  ]),
  classes: choices.classes,
  // The summer drops Französisch and adds Deutsch for every class of grade 9.
  offerings: [
    ...choices.offerings,
    ...["ma", "de"].map((id) => offering(id, { termId: summer })),
    offering("sn", { termId: summer, groupKey: "sprache" }),
    ...["ku", "mu"].map((id) =>
      offering(id, { termId: summer, groupKey: "kunst-musik", choiceRequired: true }),
    ),
  ],
  courses: choices.courses,
  subjects: choices.subjects,
  teachers: choices.teachers,
  enrollments: [winterChoice],
  kept: [],
};

/** What Lena's device holds of `rows`. */
const holding = (
  rows: Onboarding.SchoolRows,
  examSubjects: Onboarding.Student["examSubjects"] = new Map(),
  arriving = false,
) =>
  Onboarding.Held.Ready({
    arriving,
    student: {
      id: Notebook.Id.make("lena"),
      schoolName: "Demoschule am Wiesengrund",
      profile: { displayName: "Lena", adult: false },
      refused: Option.none(),
      examSubjects,
    },
    school: rows,
  });

/** The reading on the summer's first day. */
const onFirstOfSummer = (
  rows: Onboarding.SchoolRows,
  examSubjects: Onboarding.Student["examSubjects"] = new Map(),
) => Onboarding.on(holding(rows, examSubjects), date("2027-02-01"));

const termOf = (reading: Onboarding.Reading) =>
  reading._tag === "Ready" ? Option.getOrUndefined(reading.snapshot.term) : undefined;

it("lets a student in while the notebook arrives, but asks nothing before its last page", () => {
  const arriving = (rows: Onboarding.SchoolRows) =>
    Onboarding.on(holding(rows, new Map(), true), date("2027-02-01"));

  // The summer's course choice may be on a page still to come.
  assert.strictEqual(Onboarding.next(onFirstOfSummer(school)), "courses");
  assert.deepStrictEqual(arriving(school), Onboarding.Reading.Waiting({ school: false }));
  assert.strictEqual(Onboarding.next(arriving(school)), "waiting");

  const summerChoice = { ...winterChoice, termId: summer };

  assert.strictEqual(
    Onboarding.next(arriving({ ...school, enrollments: [winterChoice, summerChoice] })),
    "done",
  );
});

it("starts a past term from its recorded courses, else from its school year's other term's", () => {
  const past = (rows: Onboarding.SchoolRows, id: string) =>
    Option.flatMap(Onboarding.past(holding(rows), id), (snapshot) => snapshot.term);

  const fromWinter = Option.getOrUndefined(past(school, summer));

  assert.isDefined(fromWinter);
  assert.deepStrictEqual(fromWinter.name, "summer");
  assert.deepStrictEqual(Onboarding.earlier(fromWinter), Option.some(winterChoice));

  // Recorded for the summer, after the winter's Kurswahl went and its copy was emptied.
  const recorded = { ...winterChoice, termId: summer, courseIds: [Course.Id.make("mu")] };

  const own = Option.getOrUndefined(
    past(
      { ...school, enrollments: [], kept: [{ ...winterChoice, courseIds: [] }, recorded] },
      summer,
    ),
  );

  assert.deepStrictEqual(own?.enrollment, Option.some(recorded));
  assert.deepStrictEqual(own?.previous, Option.none());
  assert.deepStrictEqual(past(school, "spring"), Option.none());
});

it("starts the new term from last term's class and the electives it still offers", () => {
  const summerChoices = termOf(onFirstOfSummer(school));

  assert.isDefined(summerChoices);
  assert.isTrue(Onboarding.isChange(summerChoices));
  assert.deepStrictEqual(Onboarding.earlier(summerChoices), Option.some(winterChoice));

  const chooser = Onboarding.chooser(summerChoices, 9, Option.some(SchoolClass.Id.make("c10")));
  const starting = Onboarding.startingChoice(summerChoices, chooser);

  // Französisch is gone, so the Sprache group waits for an answer; Deutsch comes with the class.
  assert.deepStrictEqual(ids(starting), ["ku"]);
  assert.deepStrictEqual(ids(Enrollment.courses(summerChoices.offerings, chooser, starting)), [
    "de",
    "ku",
    "ma",
  ]);

  // Once the summer has a choice of its own, the step starts from that one.
  const own = { ...winterChoice, termId: summer, courseIds: [Course.Id.make("mu")] };
  const answered = { ...summerChoices, enrollment: Option.some(own) };

  assert.isFalse(Onboarding.isChange(answered));
  assert.deepStrictEqual(ids(Onboarding.startingChoice(answered, chooser)), ["mu"]);
});

it("keeps a Prüfungsfach's course chosen in Jahrgang 13, and shows one the choice left out", () => {
  // Mia's 13/2: Biologie is her P3, offered as "Biologie oder Chemie".
  const biology = Subject.Id.make("bi");

  const chemistry = Subject.Id.make("ch");

  const offeredTo13 = (id: string, extra: Parameters<typeof offering>[1] = {}) =>
    offering(id, {
      termId: summer,
      gradeLevels: [13],
      groupKey: "bio-chemie",
      choiceRequired: true,
      ...extra,
    });

  const rows: Onboarding.SchoolRows = {
    ...school,
    settings: { state: "DE-NI" },
    offerings: [offeredTo13("bi-1"), offeredTo13("ch-1")],
    courses: new Map([
      ["bi-1", { name: "BI1", subjectId: biology }],
      ["bi-2", { name: "BI2", subjectId: biology }],
      ["ch-1", { name: "CH1", subjectId: chemistry }],
    ]),
    subjects: new Map([
      ["bi", { name: "Biologie", shortName: "BI", kind: "Biology" }],
      ["bi12", { name: "Biologie", shortName: "BI1", kind: "Biology" }],
    ]),
    enrollments: [],
  };

  const termWith = (
    marks: ReadonlyArray<readonly [Subject.Id, 3 | 4]>,
    offerings = rows.offerings,
  ) => {
    const choices = termOf(onFirstOfSummer({ ...rows, offerings }, new Map(marks)));

    assert.isDefined(choices);

    return choices;
  };

  const thirteen = termWith([[biology, 3]]);
  const chooser = { termId: summer, gradeLevel: 13 };

  /** What is chosen once `course` is taken, `None` where it can't be. */
  const press = (
    term: Onboarding.TermChoices,
    chosen: ReadonlySet<Course.Id>,
    course: string,
    gradeLevel = 13,
  ) => {
    const choices = SubjectChoice.of(
      Onboarding.electiveGroups(term, { termId: summer, gradeLevel }),
    );

    const subject = choices.groups
      .flatMap((group) => group.subjects)
      .find(({ courses }) => courses.some((each) => each.courseId === course));

    const pressed = subject?.courses.find((each) => each.courseId === course);

    assert.isDefined(subject);
    assert.isDefined(pressed);

    return Option.map(SubjectChoice.take(choices, chosen, subject, pressed), ids);
  };

  const withBio = new Set([Course.Id.make("bi-1")]);

  const withChem = new Set([Course.Id.make("ch-1")]);

  const biologyLeftOut = (addable: boolean): ReadonlyArray<Onboarding.LeftOut> => [
    { examSubject: 3, subject: "Biologie", addable },
  ];

  // Chosen, Biologie stays, and Chemie can't replace it.
  assert.deepStrictEqual(press(thirteen, withBio, "ch-1"), Option.none());
  assert.deepStrictEqual(Onboarding.leftOut(thirteen, chooser, withBio), []);

  // A choice without it shows Biologie left out, and pressing it brings it back.
  assert.deepStrictEqual(Onboarding.leftOut(thirteen, chooser, withChem), biologyLeftOut(true));
  assert.deepStrictEqual(press(thirteen, withChem, "bi-1"), Option.some(["bi-1"]));

  // A draft from before the school put both in one group, Chemie first, shows what Fertig keeps.
  const merged = termWith([[biology, 3]], [offeredTo13("ch-1"), offeredTo13("bi-1")]);
  const drafted = Onboarding.tiles(merged, chooser, new Set([...withBio, ...withChem]));

  assert.deepStrictEqual(ids(drafted), ["ch-1"]);
  assert.deepStrictEqual(Onboarding.leftOut(merged, chooser, drafted), biologyLeftOut(true));

  // With Chemie a Prüfungsfach too, its group holds still, so Biologie changes only on Noten.
  const both = termWith([
    [biology, 3],
    [chemistry, 4],
  ]);

  assert.deepStrictEqual(Onboarding.leftOut(both, chooser, withChem), biologyLeftOut(false));

  // A class without a Biologie course leaves it out as well, though no tile shows it.
  const otherClass = termWith(
    [[biology, 3]],
    [offeredTo13("bi-1", { classIds: [SchoolClass.Id.make("c13a")] }), offeredTo13("ch-1")],
  );

  assert.deepStrictEqual(
    Onboarding.leftOut(otherClass, { ...chooser, classId: SchoolClass.Id.make("c13b") }, withChem),
    biologyLeftOut(false),
  );

  // Biologie held by a course in another group counts, so a second one isn't asked for.
  const twice = termWith(
    [[biology, 3]],
    [...rows.offerings, offeredTo13("bi-2", { groupKey: "seminar", choiceRequired: false })],
  );

  assert.deepStrictEqual(
    Onboarding.leftOut(twice, chooser, new Set([Course.Id.make("bi-2"), Course.Id.make("ch-1")])),
    [],
  );

  // Marked on Jahrgang 12's Biologie, Jahrgang 13's counts as the same Fach.
  const markedIn12 = termWith([[Subject.Id.make("bi12"), 3]]);

  assert.deepStrictEqual(press(markedIn12, withBio, "ch-1"), Option.none());
  assert.deepStrictEqual(Onboarding.leftOut(markedIn12, chooser, withBio), []);
  assert.deepStrictEqual(Onboarding.leftOut(markedIn12, chooser, withChem), biologyLeftOut(true));

  // In the Einführungsphase, Prüfungsfächer don't count yet, so the choice stays free.
  const eleventh = {
    ...thirteen,
    offerings: thirteen.offerings.map((each) => ({ ...each, gradeLevels: [11] })),
  };

  assert.deepStrictEqual(press(eleventh, withBio, "ch-1", 11), Option.some(["ch-1"]));
});

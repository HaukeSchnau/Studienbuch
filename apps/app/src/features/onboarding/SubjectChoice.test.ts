import { Course, type CourseOffering, Subject, Teacher, Term } from "@stu/core";
import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { Onboarding } from "./Onboarding.ts";
import { SubjectChoice } from "./SubjectChoice.ts";

const term = Term.Id.make("winter");
const chooser = { termId: term, gradeLevel: 13 };
const id = (course: string) => Course.Id.make(course);

interface Offered {
  /** The subject's short and long name, absent for an event. */
  readonly subject?: readonly [string, string];
  readonly group?: string;
  readonly required?: boolean;
  readonly teachers?: ReadonlyArray<string>;
}

/** Jahrgang 13 at a school that offers `courses`, each a choice of its own unless it names a group. */
const offering = (
  courses: Readonly<Record<string, Offered>>,
  examSubjects: Onboarding.TermChoices["examSubjects"] = new Map(),
): Onboarding.TermChoices => {
  const all = Object.entries(courses);

  return {
    id: term,
    name: "1. Halbjahr 2026/27",
    classes: [],
    offerings: all.map(([course, { group, required, teachers }]): CourseOffering.Row => ({
      courseId: id(course),
      termId: term,
      gradeLevels: [13],
      classIds: [],
      groupKey: group ?? course,
      choiceRequired: required,
      teacherIds: teachers?.map((each) => Teacher.Id.make(each)),
    })),
    courses: new Map(
      all.map(([course, { subject }]) => [
        course,
        subject === undefined
          ? { name: course }
          : { name: course, subjectId: Subject.Id.make(subject[0]) },
      ]),
    ),
    subjects: new Map(
      all.flatMap(([, { subject }]) =>
        subject === undefined ? [] : [[subject[0], { shortName: subject[0], name: subject[1] }]],
      ),
    ),
    teachers: new Map([
      ["bra", { shortName: "BRA", displayName: "Brandt" }],
      ["vos", { shortName: "VOS", displayName: "Voss" }],
      ["kay", { shortName: "KAY" }],
    ]),
    settings: { state: "DE-NI" },
    published: true,
    examSubjects,
    enrollment: Option.none(),
    previous: Option.none(),
  };
};

const choicesOf = (...args: Parameters<typeof offering>) =>
  SubjectChoice.of(Onboarding.electiveGroups(offering(...args), chooser));

const shown = (subjects: ReadonlyArray<SubjectChoice.Subject>) =>
  subjects.map((subject) => `${subject.name}: ${subject.courses.map((c) => c.course).join(" ")}`);

const maths = (course: string): Offered => ({ subject: [course, "Mathematik"] });

describe("SubjectChoice.of", () => {
  it("puts the courses of one subject together by its letters, whatever number and case they have", () => {
    const { own } = choicesOf({
      MA23: maths("MA23"),
      ma3: maths("ma3"),
      MA1: maths("MA1"),
      BI1: { subject: ["BI1", "Biologie"] },
      bi2: { subject: ["bi2", "Biologie"] },
    });

    assert.deepStrictEqual(shown(own), ["Biologie: BI1 bi2", "Mathematik: MA1 ma3 MA23"]);
  });

  it("shows one name for a subject whose courses the school names apart, without a number", () => {
    const { own } = choicesOf({
      en1: { subject: ["en1", "Englisch 1"] },
      en2: { subject: ["en2", "Englisch bilingual"] },
      re12: { subject: ["re12", "Religion 12"] },
    });

    assert.deepStrictEqual(shown(own), ["Englisch: en1 en2", "Religion: re12"]);
  });

  it("keeps subjects apart that only share their long name, and tells them apart", () => {
    const { own } = choicesOf({
      sp1: { subject: ["sp1", "Sport"] },
      st1: { subject: ["st1", "Sport"] },
    });

    assert.deepStrictEqual(shown(own), ["Sport (SP): sp1", "Sport (ST): st1"]);
  });

  it("lets a course without a subject stand alone under its own name", () => {
    const { own } = choicesOf({ MA1: maths("MA1"), MA2: {}, MA3: {} });

    assert.deepStrictEqual(shown(own), ["MA2: MA2", "MA3: MA3", "Mathematik: MA1"]);
  });

  it("keeps an elective group on its own, each side a subject, named once each", () => {
    const { own, groups } = choicesOf({
      ku1: { subject: ["ku1", "Kunst"], group: "kunst-musik" },
      ku2: { subject: ["ku2", "Kunst"], group: "kunst-musik" },
      mu1: { subject: ["mu1", "Musik"], group: "kunst-musik" },
      MA1: maths("MA1"),
    });

    assert.deepStrictEqual(shown(own), ["Mathematik: MA1"]);
    assert.deepStrictEqual(
      groups.map(({ label, subjects }) => [label, shown(subjects)]),
      [["Kunst oder Musik", ["Kunst: ku1 ku2", "Musik: mu1"]]],
    );
  });

  it("names a course's teachers, by their short name where the school shows no other", () => {
    const { own } = choicesOf({
      MA1: { ...maths("MA1"), teachers: ["vos", "bra"] },
      MA2: { ...maths("MA2"), teachers: ["kay"] },
      MA3: { ...maths("MA3"), teachers: ["left-the-school"] },
      MA4: maths("MA4"),
    });

    assert.deepStrictEqual(
      own.flatMap(({ courses }) => courses.map((course) => course.teachers)),
      [["Brandt", "Voss"], ["KAY"], [], []],
    );
  });
});

/** The first subject of `courses`, its course named `name`, and what is chosen after a press. */
const pressing = (...args: Parameters<typeof offering>) => {
  const choices = choicesOf(...args);
  const { own, groups } = choices;
  const subjects = [...own, ...groups.flatMap((group) => group.subjects)];

  const subjectOf = (course: string) => {
    const subject = subjects.find(({ courses }) => courses.some((c) => c.course === course));

    assert.isDefined(subject);

    return subject;
  };

  const press =
    (change: typeof SubjectChoice.take) => (chosen: ReadonlyArray<string>, course: string) => {
      const subject = subjectOf(course);
      const pressed = subject.courses.find((each) => each.course === course);

      assert.isDefined(pressed);

      return after(change(choices, new Set(chosen.map(id)), subject, pressed));
    };

  return {
    take: press(SubjectChoice.take),
    toggle: press(SubjectChoice.toggle),
    leave: (chosen: ReadonlyArray<string>, course: string) =>
      after(SubjectChoice.leave(choices, new Set(chosen.map(id)), subjectOf(course))),
  };
};

const after = (chosen: Option.Option<ReadonlySet<string>>) =>
  Option.match(chosen, { onNone: () => "stays", onSome: (each) => [...each].sort() });

describe("choosing a course", () => {
  const free = pressing({
    MA1: maths("MA1"),
    MA2: maths("MA2"),
    de1: { subject: ["de1", "Deutsch"] },
  });

  it("replaces the subject's other course, and leaves every other subject alone", () => {
    assert.deepStrictEqual(free.take(["MA1", "de1"], "MA2"), ["MA2", "de1"]);
    assert.deepStrictEqual(free.leave(["MA1", "MA2", "de1"], "MA1"), ["de1"]);
  });

  it("keeps both for a student in two courses of a subject, and lets go of one again", () => {
    assert.deepStrictEqual(free.toggle(["MA1", "de1"], "MA2"), ["MA1", "MA2", "de1"]);
    assert.deepStrictEqual(free.toggle(["MA1", "MA2"], "MA1"), ["MA2"]);
  });

  it("takes one course of an elective group, and leaves none open where the group must be answered", () => {
    const groups = pressing({
      ku1: { subject: ["ku1", "Kunst"], group: "kunst-musik", required: true },
      ku2: { subject: ["ku2", "Kunst"], group: "kunst-musik", required: true },
      mu1: { subject: ["mu1", "Musik"], group: "kunst-musik", required: true },
      fr1: { subject: ["fr1", "Französisch"], group: "sprache" },
      sn1: { subject: ["sn1", "Spanisch"], group: "sprache" },
    });

    assert.deepStrictEqual(groups.take(["ku1", "fr1"], "mu1"), ["fr1", "mu1"]);
    assert.deepStrictEqual(groups.take(["ku1"], "ku2"), ["ku2"]);
    assert.deepStrictEqual(groups.leave(["ku1"], "ku1"), "stays");
    assert.deepStrictEqual(groups.leave(["fr1"], "fr1"), []);
  });

  it("never leaves a Prüfungsfach, but moves it to another course of its subject", () => {
    const marked = pressing(
      {
        MA1: maths("MA1"),
        MA2: maths("MA2"),
        bi1: { subject: ["bi1", "Biologie"], group: "bio-chemie" },
        ch1: { subject: ["ch1", "Chemie"], group: "bio-chemie" },
      },
      new Map([
        ["MA1", 1],
        ["MA2", 1],
        ["bi1", 3],
      ]),
    );

    assert.deepStrictEqual(marked.leave(["MA1"], "MA1"), "stays");
    assert.deepStrictEqual(marked.take(["MA1"], "MA2"), ["MA2"]);
    assert.deepStrictEqual(marked.toggle(["MA1", "MA2"], "MA1"), ["MA2"]);
    assert.deepStrictEqual(marked.toggle(["MA1"], "MA1"), "stays");
    assert.deepStrictEqual(marked.take(["bi1"], "ch1"), "stays");
  });
});

it("bars a subject none of whose courses can be taken, however many it has", () => {
  const choices = choicesOf(
    {
      bi1: { subject: ["bi1", "Biologie"], group: "bio-chemie" },
      ch1: { subject: ["ch1", "Chemie"], group: "bio-chemie" },
      ch2: { subject: ["ch2", "Chemie"], group: "bio-chemie" },
      MA1: maths("MA1"),
    },
    new Map([["bi1", 3]]),
  );

  const barred = (chosen: ReadonlyArray<string>) =>
    [...choices.groups.flatMap((group) => group.subjects), ...choices.own].flatMap((subject) =>
      SubjectChoice.isBarred(choices, new Set(chosen.map(id)), subject) ? [subject.name] : [],
    );

  assert.deepStrictEqual([barred(["bi1"]), barred(["ch1"]), barred([])], [["Chemie"], [], []]);
});

it("says a course's own subject only where the courses of one sticker have different ones", () => {
  const { own } = choicesOf({
    re1: { subject: ["re1", "Evangelische Religion 1"] },
    re2: { subject: ["re2", "Katholische Religion 2"] },
    MA1: { subject: ["MA1", "Mathematik 1"] },
    MA2: { subject: ["MA2", "Mathematik 2"] },
  });

  assert.deepStrictEqual(
    own.map((subject) => [
      subject.name,
      ...subject.courses.map((course) =>
        Option.getOrNull(SubjectChoice.ownSubject(subject, course)),
      ),
    ]),
    [
      ["Mathematik", null, null],
      ["RE", "Evangelische Religion", "Katholische Religion"],
    ],
  );
});

it("lets go of Sporttheorie while Sport still stands for the Prüfungsfach", () => {
  const sport = pressing(
    { sp1: { subject: ["sp1", "Sport"] }, st1: { subject: ["st1", "Sport"] } },
    new Map([
      ["sp1", 5],
      ["st1", 5],
    ]),
  );

  assert.deepStrictEqual(sport.leave(["sp1", "st1"], "st1"), ["sp1"]);
  assert.deepStrictEqual(sport.leave(["sp1"], "sp1"), "stays");
});

describe("SubjectChoice.progress", () => {
  const choices = choicesOf({
    MA1: maths("MA1"),
    ku1: { subject: ["ku1", "Kunst"], group: "kunst-musik", required: true },
    mu1: { subject: ["mu1", "Musik"], group: "kunst-musik", required: true },
  });

  const free = choicesOf({ MA1: maths("MA1") });
  const step = { before: [], rest: false };

  it.each([
    {
      name: "says all the button waits for, and beside it what comes first",
      progress: SubjectChoice.progress(choices, new Set(), { ...step, before: ["Klasse"] }),
      waitsFor: "Noch zu wählen: Klasse; Kunst oder Musik",
      beside: "Noch zu wählen: Klasse",
    },
    {
      name: "counts once nothing is open",
      progress: SubjectChoice.progress(choices, new Set(["MA1", "ku1"]), step),
      waitsFor: undefined,
      beside: "2 Fächer",
    },
    {
      name: "waits while the plan is empty",
      progress: SubjectChoice.progress(free, new Set(), step),
      waitsFor: "Noch kein Fach",
      beside: "Noch kein Fach",
    },
    {
      name: "has nothing to say of a plan that has courses anyway",
      progress: SubjectChoice.progress(free, new Set(), { ...step, rest: true }),
      waitsFor: undefined,
      beside: undefined,
    },
    {
      name: "doesn't wait where the school offers nothing",
      progress: SubjectChoice.progress(choicesOf({}), new Set(), step),
      waitsFor: undefined,
      beside: undefined,
    },
  ])("$name", ({ progress, waitsFor, beside }) => {
    assert.deepStrictEqual(progress, { waitsFor, beside });
  });
});

it("names the groups that must be answered and aren't", () => {
  const choices = choicesOf({
    ku1: { subject: ["ku1", "Kunst"], group: "kunst-musik", required: true },
    mu1: { subject: ["mu1", "Musik"], group: "kunst-musik", required: true },
    fr1: { subject: ["fr1", "Französisch"], group: "sprache" },
    sn1: { subject: ["sn1", "Spanisch"], group: "sprache" },
    MA1: maths("MA1"),
  });

  assert.deepStrictEqual(
    [[], ["MA1"], ["mu1"]].map((chosen) => SubjectChoice.open(choices, new Set(chosen))),
    [["Kunst oder Musik"], ["Kunst oder Musik"], []],
  );
});

it("counts the subjects taken, one with two courses once", () => {
  const choices = choicesOf({
    MA1: maths("MA1"),
    MA2: maths("MA2"),
    ku1: { subject: ["ku1", "Kunst"], group: "kunst-musik" },
    mu1: { subject: ["mu1", "Musik"], group: "kunst-musik" },
  });

  assert.deepStrictEqual(
    [[], ["MA1", "MA2"], ["MA1", "MA2", "mu1"]].map((chosen) =>
      SubjectChoice.count(choices, new Set(chosen)),
    ),
    [0, 1, 2],
  );
});

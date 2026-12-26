import { describe, expect, it } from "@effect/vitest";
import { Course, type CourseOffering, Subject, Teacher, Term, TermChange } from "@stu/core";
import * as Option from "effect/Option";

import type { Onboarding } from "../onboarding/Onboarding.ts";
import { TermChangeSlip } from "./TermChangeSlip.ts";

const summer = Term.Id.make("summer");
const id = (course: string) => Course.Id.make(course);

const row = (...courses: ReadonlyArray<string>) => ({
  termId: summer,
  gradeLevel: 11,
  courseIds: courses.map(id),
});

const offering = (course: string, teacher: string): CourseOffering.Row => ({
  courseId: id(course),
  termId: summer,
  gradeLevels: [11],
  classIds: [],
  groupKey: course,
  teacherIds: [Teacher.Id.make(teacher)],
});

const subject = (key: string, name: string) =>
  [key, { name, shortName: key.toUpperCase() }] as const;

/** Lena had Deutsch, Kunst and Mathematik. The summer has two new courses of Mathematik. */
const term: Onboarding.TermChoices = {
  id: summer,
  name: "2. Halbjahr 2026/27",
  classes: [],
  offerings: [offering("ma-4", "pet"), offering("ma-5", "yil")],
  courses: new Map(
    ["de-1", "ku-1", "ma-1", "ma-4", "ma-5"].map((course) => [
      course,
      { name: course.toUpperCase(), subjectId: Subject.Id.make(course.slice(0, 2)) },
    ]),
  ),
  subjects: new Map([
    subject("de", "Deutsch"),
    subject("ku", "Kunst"),
    subject("ma", "Mathematik"),
  ]),
  teachers: new Map([
    ["pet", { shortName: "PET", displayName: "Petersen" }],
    ["yil", { shortName: "YIL", displayName: "Yilmaz" }],
  ]),
  settings: {},
  published: true,
  examSubjects: new Map(),
  enrollment: Option.none(),
  previous: Option.some({ ...row("de-1", "ku-1", "ma-1"), termId: Term.Id.make("winter") }),
};

const missing = (course: string, ...instead: ReadonlyArray<string>) => ({
  courseId: id(course),
  instead: instead.map(id),
});

const named = (
  goOn: ReadonlyArray<string>,
  first: TermChange.Missing,
  ...others: ReadonlyArray<TermChange.Missing>
) => TermChange.Change.Named({ termId: summer, row: row(...goOn), missing: [first, ...others] });

/** The slip in short: its titles, what "Stimmt so" saves, the groups to tap, and whether it is yellow. */
const slip = (change: Onboarding.Asked["change"]) =>
  Option.map(
    TermChangeSlip.of({
      change,
      term,
      last: ["de-1", "ku-1", "ma-1"].map(id),
    }),
    (each) => ({
      titles: each.said.map(({ title }) => title),
      same: Option.getOrUndefined(Option.map(each.same, ({ courseIds }) => courseIds.join(" "))),
      groups: each.groups.map(({ course, teachers }) => [course, ...teachers].join(" ")),
      yellow: each.chooses,
    }),
  );

describe("TermChangeSlip.of", () => {
  it.each([
    {
      name: "asks for a yes without the subject that ends",
      change: named(["de-1"], missing("ku-1")),
      shown: {
        titles: ["Kunst fehlt im neuen Halbjahr in deinem Plan."],
        same: "de-1",
        groups: [],
        yellow: false,
      },
    },
    {
      name: "takes the one new course with the yes",
      change: named(["de-1", "ku-1"], missing("ma-1", "ma-4")),
      shown: {
        titles: ["Mathematik ist im neuen Halbjahr ein anderer Kurs."],
        same: "de-1 ku-1 ma-4",
        groups: [],
        yellow: true,
      },
    },
    {
      name: "offers two groups to tap, and no yes without one",
      change: named(["de-1", "ku-1"], missing("ma-1", "ma-4", "ma-5")),
      shown: {
        titles: ["Mathematik hat im neuen Halbjahr zwei Gruppen."],
        same: undefined,
        groups: ["MA-4 Petersen", "MA-5 Yilmaz"],
        yellow: true,
      },
    },
    {
      name: "leaves two missing subjects with a choice to the page",
      change: named(["de-1"], missing("ku-1"), missing("ma-1", "ma-4", "ma-5")),
      shown: {
        titles: [
          "Kunst fehlt im neuen Halbjahr in deinem Plan.",
          "Mathematik hat im neuen Halbjahr zwei Gruppen.",
        ],
        same: undefined,
        groups: [],
        yellow: true,
      },
    },
  ])("$name", ({ change, shown }) => {
    expect(slip(change)).toEqual(Option.some(shown));
  });

  it("names the subjects that end in one sentence, and each replaced one in its own", () => {
    const change = named([], missing("de-1"), missing("ku-1"), missing("ma-1", "ma-4"));

    expect(slip(change)).toEqual(
      Option.some({
        titles: [
          "Deutsch und Kunst fehlen im neuen Halbjahr in deinem Plan.",
          "Mathematik ist im neuen Halbjahr ein anderer Kurs.",
        ],
        same: "ma-4",
        groups: [],
        yellow: true,
      }),
    );
  });

  it("speaks of other courses only where some go on", () => {
    const texts = (goOn: ReadonlyArray<string>) =>
      Option.map(
        TermChangeSlip.of({
          change: named(goOn, missing("de-1"), missing("ku-1"), missing("ma-1")),
          term,
          last: ["de-1", "ku-1", "ma-1"].map(id),
        }),
        (shown) => shown.said,
      );

    const title = "Deutsch, Kunst und Mathematik fehlen im neuen Halbjahr in deinem Plan.";

    expect(texts(["sp-1"])).toEqual(
      Option.some([{ title, text: "Dein Plan geht mit deinen anderen Kursen weiter." }]),
    );
    expect(texts([])).toEqual(Option.some([{ title, text: undefined }]));
  });

  // IGS Lilienthal gives both the same long name.
  it("tells Sport and Sporttheorie apart by their letters", () => {
    const sports: Onboarding.TermChoices = {
      ...term,
      courses: new Map([
        ["sp-1", { name: "SP-1", subjectId: Subject.Id.make("sp") }],
        ["st-1", { name: "ST-1", subjectId: Subject.Id.make("st") }],
      ]),
      subjects: new Map([
        ["sp", { name: "Sport", shortName: "SP" }],
        ["st", { name: "Sport", shortName: "ST" }],
      ]),
    };

    const shown = Option.getOrThrow(
      TermChangeSlip.of({
        change: named(["sp-1"], missing("st-1")),
        term: sports,
        last: ["sp-1", "st-1"].map(id),
      }),
    );

    expect(shown.said.map(({ title }) => title)).toEqual([
      "Sport (ST) fehlt im neuen Halbjahr in deinem Plan.",
    ]);
    expect(shown.subjects.map(({ name, missing: gone }) => [name, gone])).toEqual([
      ["Sport (SP)", false],
      ["Sport (ST)", true],
    ]);
  });

  it("says that something for the whole Jahrgang is missing, until the student has answered", () => {
    const more = (
      enrollment: Onboarding.TermChoices["enrollment"],
      ...goOn: ReadonlyArray<string>
    ) =>
      Option.map(
        TermChangeSlip.of({
          change: named(goOn, missing("ku-1")),
          term: { ...term, enrollment },
          last: ["de-1", "ku-1", "ma-1"].map(id),
        }),
        (shown) => shown.more,
      );

    expect([
      more(Option.none(), "de-1", "ma-1"),
      more(Option.none(), "de-1", "ma-1", "projekt"),
      more(Option.some(row("de-1", "ku-1", "ma-1", "projekt")), "de-1", "ma-1", "projekt"),
    ]).toEqual([false, true, false].map(Option.some));
  });

  it("leaves a Halbjahr in which too much changed to the course step", () => {
    expect(slip(TermChange.Change.Choose({ termId: summer, row: row() }))).toEqual(Option.none());
  });
});

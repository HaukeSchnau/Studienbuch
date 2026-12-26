import { describe, expect, it } from "@effect/vitest";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";
import { Subject } from "../school/Subject.ts";
import { Fixture } from "../testing/Fixture.ts";
import { GradeRules } from "./GradeRules.ts";
import { WrittenShare } from "./WrittenShare.ts";
import { Standing } from "./Standing.ts";

// The cases follow the worked examples in the grade rules research for D84 (Niedersachsen, 2026/27).

const niedersachsen: GradeRules.Settings = { state: "DE-NI" };

const englisch = Subject.Id.make("englisch");

/** IGS Lilienthal's settings with an invented Englisch share, since the school publishes none. */

const igs: GradeRules.Settings = {
  state: "DE-NI",
  firstGradedLevel: 8,
  writtenShareBySubject: [{ subjectId: englisch, share: { written: 2, other: 3 } }],
};

type Entry = readonly [kind: GradeRules.Kind, value: number, date: string, confirmed?: boolean];

const grades = (entries: ReadonlyArray<Entry>): ReadonlyArray<Standing.Grade> =>
  entries.map(([kind, value, date, confirmed = true], index) => ({
    id: `grade-${index}`,
    kind,
    value,
    date: Fixture.date(date),
    confirmed,
  }));

const shown = (value: BigDecimal.BigDecimal) => value.pipe(Standing.rounded, BigDecimal.format);

const estimateText = ({ value, from, share }: Standing.Estimate) =>
  `≈ ${shown(value)} from ${from}, ${share.ratio.written}:${share.ratio.other} by ${share.from}`;

/** A Stand as one line, so each row reads like the screen. */

const text: (result: Standing.Result) => string = Standing.Result.$match({
  Entered: ({ grade, newer, estimate }) =>
    [
      `${grade.value} on ${CivilTime.format(grade.date)}`,
      ...(newer > 0 ? [`${newer} newer`] : []),
      ...Option.toArray(Option.map(estimate, estimateText)),
    ].join(" · "),
  Estimated: ({ estimate }) => estimateText(estimate),
  None: () => "none",
});

const rulesFor = (settings: GradeRules.Settings, gradeLevel: number) =>
  Option.getOrThrow(GradeRules.forTerm(settings, gradeLevel));

interface Course {
  readonly entries: ReadonlyArray<Entry>;
  readonly settings?: GradeRules.Settings;
  /** The share the student set for the course. */
  readonly course?: WrittenShare.Ratio;
  readonly examSubject?: GradeRules.ExamSubject;
}

const stand = ({ entries, settings = niedersachsen, course }: Course, gradeLevel: number) =>
  Standing.ofCourse(
    grades(entries),
    GradeRules.share(rulesFor(settings, gradeLevel), settings, englisch, course),
  );

// Mathematik as P1 through the first Halbjahr of 2026/27, as the research's example 7.1 goes.
const klausur12: Entry = ["Written", 12, "2026-09-18"];

const mitarbeit10: Entry = ["Oral", 10, "2026-10-21"];

const klausur9: Entry = ["Written", 9, "2026-10-30"];

const klausur9Unsigned: Entry = ["Written", 9, "2026-10-30", false];

const zwischenstand11: Entry = ["Overall", 11, "2026-11-06"];

const zwischenstand11Unsigned: Entry = ["Overall", 11, "2026-11-06", false];

const klausur14: Entry = ["Written", 14, "2026-11-26"];

const englischWeek: ReadonlyArray<Entry> = [
  ["Written", 14, "2026-10-01"],
  ["Oral", 13, "2026-11-01"],
];

const courseRows: ReadonlyArray<Course & { rule: string; gradeLevel?: number; text: string }> = [
  {
    rule: "a Klausur alone gives a written estimate",
    entries: [klausur12],
    text: "≈ 12 from Written, 1:1 by State",
  },
  {
    rule: "Klausuren and the Mitarbeit mix 1:1 by the state's default",
    entries: [klausur12, mitarbeit10],
    text: "≈ 11 from Both, 1:1 by State",
  },
  {
    rule: "a Klausur waiting for a signature counts for nothing",
    entries: [klausur12, mitarbeit10, klausur9Unsigned],
    text: "≈ 11 from Both, 1:1 by State",
  },
  {
    rule: "each Klausur counts once, and 10.25 shows rounded up",
    entries: [klausur12, mitarbeit10, klausur9],
    text: "≈ 10.3 from Both, 1:1 by State",
  },
  {
    rule: "a Zwischenstand waiting for a signature leaves the estimate",
    entries: [klausur12, mitarbeit10, klausur9, zwischenstand11Unsigned],
    text: "≈ 10.3 from Both, 1:1 by State",
  },
  {
    rule: "a confirmed Zwischenstand wins over the estimate",
    entries: [klausur12, mitarbeit10, klausur9, zwischenstand11],
    text: "11 on 2026-11-06",
  },
  {
    rule: "a newer Klausur shows the estimate beside the entered Stand",
    entries: [klausur12, mitarbeit10, klausur9, zwischenstand11, klausur14],
    text: "11 on 2026-11-06 · 1 newer · ≈ 10.8 from Both, 1:1 by State",
  },
  {
    rule: "the latest Gesamtnote is the Stand",
    entries: [klausur12, zwischenstand11, klausur14, ["Overall", 12, "2027-01-29"]],
    text: "12 on 2027-01-29",
  },
  {
    rule: "the latest Mitarbeit counts, not their mean",
    entries: [
      ["Oral", 9, "2026-10-01"],
      ["Oral", 12, "2026-11-01"],
    ],
    text: "≈ 12 from Oral, 1:1 by State",
  },
  {
    rule: "a half point of Mitarbeit counts as entered",
    entries: [
      ["Written", 10, "2026-10-01"],
      ["Oral", 12.5, "2026-11-01"],
    ],
    text: "≈ 11.3 from Both, 1:1 by State",
  },
  {
    rule: "the student's share for the course wins: Klausuren 40 %",
    entries: englischWeek,
    course: { written: 2, other: 3 },
    text: "≈ 13.4 from Both, 2:3 by Course",
  },
  {
    rule: "the school's share for the subject wins over the state's",
    entries: englischWeek,
    settings: igs,
    text: "≈ 13.4 from Both, 2:3 by School",
  },
  {
    rule: "the student's share wins over the school's",
    entries: englischWeek,
    settings: igs,
    course: { written: 1, other: 2 },
    text: "≈ 13.3 from Both, 1:2 by Course",
  },
  {
    rule: "a kind whose share is 0 doesn't count",
    entries: [["Written", 14, "2026-10-01"]],
    course: { written: 0, other: 1 },
    text: "none",
  },
  {
    rule: "the Gesamtnote on Sek I's 1 to 6 scale wins the same way",
    entries: [
      ["Written", 2, "2026-10-01"],
      ["Overall", 3, "2026-11-01"],
    ],
    settings: igs,
    gradeLevel: 9,
    text: "3 on 2026-11-01",
  },
  { rule: "no confirmed grade gives no Stand", entries: [], text: "none" },
];

describe("Standing.ofCourse", () => {
  it.each(courseRows)("$rule", ({ gradeLevel = 12, text: expected, ...course }) => {
    expect(text(stand(course, gradeLevel))).toBe(expected);
  });

  it("shows the latest Gesamtnote as waiting until it is signed", () => {
    const signed = grades([zwischenstand11]);
    const unsigned = grades([zwischenstand11, ["Overall", 12, "2026-12-01", false]]);

    expect(Option.map(Standing.waiting(unsigned), ({ value }) => value)).toEqual(Option.some(12));
    expect(Standing.waiting(signed)).toEqual(Option.none());
  });
});

// The research's example 7.2: Jg. 12, Q1/1, on 16.11.2026.
const mathematik: Course = { examSubject: 1, entries: [["Overall", 11, "2026-11-06"]] };

const biologie: Course = {
  examSubject: 2,
  entries: [
    ["Written", 8, "2026-10-01"],
    ["Oral", 11, "2026-11-10", false],
  ],
};

const englischP3: Course = {
  examSubject: 3,
  entries: englischWeek,
  course: { written: 2, other: 3 },
};

const geschichte: Course = {
  examSubject: 4,
  entries: [
    ["Written", 6, "2026-10-01"],
    ["Oral", 9, "2026-11-01"],
  ],
};

const deutsch: Course = { examSubject: 5, entries: [["Overall", 12, "2026-11-10"]] };

const physik: Course = {
  entries: [
    ["Written", 7, "2026-10-01"],
    ["Oral", 10, "2026-11-01"],
  ],
};

const kunst: Course = {
  entries: [
    ["Written", 13, "2026-10-01"],
    ["Oral", 14, "2026-11-01"],
  ],
};

const sport: Course = { entries: [] };

const q11 = [mathematik, biologie, englischP3, geschichte, deutsch, physik, kunst, sport];

const averageText = (gradeLevel: number, courses: ReadonlyArray<Course>) =>
  Option.match(
    Standing.average(
      rulesFor(niedersachsen, gradeLevel),
      courses.map((course) => ({
        examSubject: course.examSubject,
        standing: stand(course, gradeLevel),
      })),
    ),
    {
      onNone: () => "none",
      onSome: ({ value, estimated, counted, of, weighting }) =>
        `${estimated ? "≈ " : ""}${shown(value)} aus ${counted} von ${of}, ${weighting}`,
    },
  );

const averageRows: ReadonlyArray<{
  rule: string;
  gradeLevel: number;
  courses: ReadonlyArray<Course>;
  text: string;
}> = [
  {
    rule: "the Qualifikationsphase counts P1 and P2 twice, as Block I does",
    gradeLevel: 12,
    courses: q11,
    text: "≈ 10.3 aus 7 von 8, BlockI",
  },
  {
    rule: "the Einführungsphase takes the plain mean",
    gradeLevel: 11,
    courses: q11,
    text: "≈ 10.6 aus 7 von 8, Plain",
  },
  {
    rule: "entered Stände alone carry no ≈",
    gradeLevel: 11,
    courses: [mathematik, deutsch],
    text: "11.5 aus 2 von 2, Plain",
  },
  {
    rule: "a year's average takes the courses of both its terms",
    gradeLevel: 11,
    courses: [mathematik, deutsch, mathematik, sport],
    text: "11.3 aus 3 von 4, Plain",
  },
  {
    rule: "courses without a Stand give no average",
    gradeLevel: 12,
    courses: [sport],
    text: "none",
  },
];

describe("Standing.average", () => {
  it.each(averageRows)("$rule", ({ gradeLevel, courses, text: expected }) => {
    expect(averageText(gradeLevel, courses)).toBe(expected);
  });
});

const scaleRows: ReadonlyArray<{
  rule: string;
  settings: GradeRules.Settings;
  gradeLevel: number;
  scale: GradeRules.Scale | undefined;
}> = [
  { rule: "the Oberstufe grades in points", settings: igs, gradeLevel: 13, scale: "Points" },
  { rule: "an IGS grades Jg. 8 1 to 6", settings: igs, gradeLevel: 8, scale: "Marks" },
  { rule: "an IGS writes reports below Jg. 8", settings: igs, gradeLevel: 7, scale: "Report" },
  {
    rule: "a school that sets no first level grades every level",
    settings: niedersachsen,
    gradeLevel: 5,
    scale: "Marks",
  },
  {
    rule: "a state core doesn't know has no rules",
    settings: { state: "DE-BY" },
    gradeLevel: 12,
    scale: undefined,
  },
  { rule: "a school without a state has no rules", settings: {}, gradeLevel: 12, scale: undefined },
];

const acceptRows: ReadonlyArray<{
  rule: string;
  scale: GradeRules.Scale;
  kind: GradeRules.Kind;
  value: number;
  endOfTerm?: boolean;
  accepted: boolean;
}> = [
  {
    rule: "a Klausur takes whole points",
    scale: "Points",
    kind: "Written",
    value: 12,
    accepted: true,
  },
  {
    rule: "a Klausur takes no half points",
    scale: "Points",
    kind: "Written",
    value: 12.5,
    accepted: false,
  },
  {
    rule: "the Zwischenstand takes half points",
    scale: "Points",
    kind: "Overall",
    value: 12.5,
    accepted: true,
  },
  {
    rule: "the Gesamtnote at the term's end takes no half points",
    scale: "Points",
    kind: "Overall",
    value: 12.5,
    endOfTerm: true,
    accepted: false,
  },
  {
    rule: "the Mitarbeit takes no quarter points",
    scale: "Points",
    kind: "Oral",
    value: 12.25,
    accepted: false,
  },
  { rule: "points end at 15", scale: "Points", kind: "Written", value: 16, accepted: false },
  { rule: "points start at 0", scale: "Points", kind: "Oral", value: -0.5, accepted: false },
  { rule: "marks start at 1", scale: "Marks", kind: "Overall", value: 0, accepted: false },
  { rule: "marks end at 6", scale: "Marks", kind: "Written", value: 6, accepted: true },
  { rule: "marks take no halves", scale: "Marks", kind: "Overall", value: 2.5, accepted: false },
  { rule: "a report takes no grade", scale: "Report", kind: "Oral", value: 2, accepted: false },
];

const rangeRows: ReadonlyArray<{
  rule: string;
  ratio: WrittenShare.Ratio;
  gradeLevel: number;
  outside: boolean;
}> = [
  {
    rule: "Klausuren at 40 % lie inside the Oberstufe's range",
    ratio: { written: 2, other: 3 },
    gradeLevel: 12,
    outside: false,
  },
  {
    rule: "a third is the range's lower end",
    ratio: { written: 1, other: 2 },
    gradeLevel: 12,
    outside: false,
  },
  {
    rule: "a half is the range's upper end",
    ratio: { written: 1, other: 1 },
    gradeLevel: 12,
    outside: false,
  },
  {
    rule: "Klausuren at 60 % warn",
    ratio: { written: 3, other: 2 },
    gradeLevel: 12,
    outside: true,
  },
  {
    rule: "Klausuren at a quarter warn",
    ratio: { written: 1, other: 3 },
    gradeLevel: 12,
    outside: true,
  },
  {
    rule: "Sek I has no range to warn about",
    ratio: { written: 3, other: 1 },
    gradeLevel: 9,
    outside: false,
  },
];

describe("GradeRules", () => {
  it.each(scaleRows)("$rule", ({ settings, gradeLevel, scale }) => {
    expect(Option.getOrUndefined(GradeRules.forTerm(settings, gradeLevel))?.scale).toBe(scale);
  });

  it.each(acceptRows)("$rule", ({ scale, kind, value, endOfTerm, accepted }) => {
    expect(GradeRules.accepts(scale, kind, value, endOfTerm)).toBe(accepted);
  });

  it.each(rangeRows)("$rule", ({ ratio, gradeLevel, outside }) => {
    expect(GradeRules.outsideRange(rulesFor(igs, gradeLevel), ratio)).toBe(outside);
  });

  it("refuses a ratio without a part above 0", () => {
    const decode = Schema.decodeUnknownOption(WrittenShare.Ratio);

    expect(decode({ written: 0, other: 0 })).toEqual(Option.none());
    expect(decode({ written: 2, other: 3 })).toEqual(Option.some({ written: 2, other: 3 }));
  });
});

describe("two grades on one day", () => {
  const at = (time: string) => DateTime.makeUnsafe(`2026-12-25T${time}:00.000Z`);

  const onDay = (
    id: string,
    value: number,
    rest: Partial<Standing.Grade> = {},
  ): Standing.Grade => ({
    id,
    kind: "Oral",
    value,
    date: Fixture.date("2026-12-25"),
    confirmed: true,
    ...rest,
  });

  const overall = { kind: "Overall" } as const;
  const report = { kind: "Overall", endOfTerm: true } as const;

  // The ids are random, so in half of the cases the one that must not count has the greater one.
  it.each([
    [
      "the one entered last",
      onDay("a", 12, { enteredAt: at("16:05") }),
      onDay("b", 7, { enteredAt: at("16:00") }),
    ],
    [
      "the one entered last, whatever its id",
      onDay("b", 12, { enteredAt: at("16:05") }),
      onDay("a", 7, { enteredAt: at("16:00") }),
    ],
    [
      "the one with a time over an older app's without",
      onDay("a", 12, { enteredAt: at("16:05") }),
      onDay("b", 7),
    ],
    ["of two without a time, the greater id on every device", onDay("b", 12), onDay("a", 7)],
    [
      "a Zwischenstand entered last",
      onDay("a", 9.5, { ...overall, enteredAt: at("16:05") }),
      onDay("b", 8, { ...overall, enteredAt: at("16:00") }),
    ],
    [
      "the Zeugnisnote over a Zwischenstand entered after it",
      onDay("a", 11, { ...report, enteredAt: at("16:00") }),
      onDay("b", 9.5, { ...overall, enteredAt: at("16:05") }),
    ],
    [
      "the Zeugnisnote over a Zwischenstand entered before it",
      onDay("a", 11, { ...report, enteredAt: at("16:05") }),
      onDay("b", 9.5, { ...overall, enteredAt: at("16:00") }),
    ],
    [
      "an older app's Zeugnisnote over a Zwischenstand",
      onDay("a", 11, report),
      onDay("b", 9.5, { ...overall, enteredAt: at("16:05") }),
    ],
  ])("%s counts", (_, counts, other) => {
    const share: GradeRules.Share = { ratio: { written: 1, other: 1 }, from: "State" };

    for (const both of [
      [counts, other],
      [other, counts],
    ]) {
      const { oral } = Standing.parts(both);

      expect(
        Option.map(counts.kind === "Oral" ? oral : Option.some(counts), ({ id }) => id),
      ).toEqual(Option.some(counts.id));
      expect(
        Option.map(Standing.value(Standing.ofCourse(both, share)), BigDecimal.toNumberUnsafe),
      ).toEqual(Option.some(counts.value));
    }
  });
});

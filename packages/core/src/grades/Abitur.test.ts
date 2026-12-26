import { describe, expect, it } from "@effect/vitest";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import type { Subject } from "../school/Subject.ts";
import { Abitur } from "./Abitur.ts";

// The first case is the research's example 7.3 (D84): the mathematisch-naturwissenschaftliche
// Profil after three Halbjahre, every result an entered Gesamtnote.

/** A subject's results by Halbjahr: `undefined` where it isn't chosen, `null` where it has no Stand. */
type Results = ReadonlyArray<number | null | undefined>;

/**
 * `estimated` names the estimated results as `subject@index`, `levels` each Halbjahr's Jahrgang. The
 * first one is a school year's `half`.
 */
const halbjahre = (
  subjects: Readonly<Record<string, Results>>,
  estimated: ReadonlySet<string>,
  levels: ReadonlyArray<number>,
  half: 0 | 1,
): Abitur.Input["halbjahre"] => {
  const count = Math.max(...Object.values(subjects).map((results) => results.length));

  return Array.from({ length: count }, (_, index) => ({
    name: `${String(index + 1)}. Halbjahr`,
    schoolYear: String(Math.floor((index + half) / 2)),
    gradeLevel: levels[index] ?? 13,
    chosen: Object.keys(subjects).filter((subject) => subjects[subject]?.[index] !== undefined),
    results: new Map(
      Object.entries(subjects).flatMap(([subject, results]) => {
        const result = results[index];

        return result === undefined || result === null
          ? []
          : [
              [
                subject,
                {
                  value: BigDecimal.fromNumberUnsafe(result),
                  estimated: estimated.has(`${subject}@${String(index)}`),
                },
              ] as const,
            ];
      }),
    ),
  }));
};

const marks = (...subjects: ReadonlyArray<string>) =>
  new Map(
    subjects.flatMap((subject, index) => {
      const mark = ([1, 2, 3, 4, 5] as const).at(index);

      return mark === undefined ? [] : [[subject, mark] as const];
    }),
  );

const mathsAndScience = {
  ma: [11, 12, 10],
  bi: [9, 10, 11],
  en: [13, 12, 13],
  ge: [8, 9, 7],
  de: [10, 11, 10],
  ph: [7, 4, 8],
  ku: [12, 13],
  pw: [9, 10],
  wn: [11, 12],
  sf: [12, 11],
};

const project = (
  subjects: Readonly<Record<string, Results>>,
  marked: ReadonlyArray<string>,
  estimated: ReadonlySet<string> = new Set(),
  levels: ReadonlyArray<number> = [12, 12, 13, 13],
  results: Readonly<Record<string, number>> = {},
  kinds: ReadonlyMap<string, Subject.Kind> = new Map(),
  half: 0 | 1 = 0,
) =>
  Abitur.project({
    halbjahre: halbjahre(subjects, estimated, levels, half),
    examSubjects: marks(...marked),
    results: new Map(Object.entries(results)),
    kinds,
  });

/** The exams as the card lists them: an entered result, "≈" and the mean, or "–" without one. */
const exams = (projection: Abitur.Projection) =>
  projection.exams.map(
    ({ subject, points, estimated }) =>
      `${subject} ${estimated ? "≈ " : ""}${Option.match(points, {
        onNone: () => "–",
        onSome: (each) => BigDecimal.format(BigDecimal.round(each, { scale: 1 })),
      })}`,
  );

const p = ["ma", "bi", "en", "ge", "de"] as const;

const four = (value: number) => [value, value, value, value];

describe("Abitur.project", () => {
  it("fills the Halbjahre to come with each subject's mean, and the twelfth other result with the others' mean", () => {
    // P1 and P2: 2 × (11 + 12 + 10 + 11) + 2 × (9 + 10 + 11 + 10) = 168. P3 to P5: 38 + 38/3,
    // 24 + 8 and 31 + 31/3 make 124. The other 11 results make 109, and 109/11 the twelfth.
    // Block I = 292 + 118,9 = 411. The exams: 11 + 10 + 12,67 + 8 + 10,33 = 52, so Block II 208.
    const projection = project(mathsAndScience, p);

    expect(projection).toMatchObject({
      blockI: { points: 411, estimated: true },
      blockII: { points: 208, estimated: true },
      total: 619,
      grade: Option.some(22),
      shortfalls: [],
      halbjahre: 3,
    });

    expect(exams(projection)).toEqual(["ma ≈ 11", "bi ≈ 10", "en ≈ 12.7", "ge ≈ 8", "de ≈ 10.3"]);
  });

  it("counts each entered exam result instead of its estimate, and Block II is exact once all five are in", () => {
    // Mathematik's 14 replaces its ≈ 11: 52 + 3 = 55, so Block II 220.
    expect(project(mathsAndScience, p, new Set(), undefined, { ma: 14 })).toMatchObject({
      blockII: { points: 220, estimated: true },
      total: 631,
    });

    // The research's 11, 10, 12, 8 and 10: Block II = 4 × 51 = 204, E = 615, so 2,2.
    const entered = project(mathsAndScience, p, new Set(), undefined, {
      ma: 11,
      bi: 10,
      en: 12,
      ge: 8,
      de: 10,
      // Kunst is no Prüfungsfach, so its result counts nowhere.
      ku: 15,
    });

    expect(entered).toMatchObject({
      blockI: { points: 411, estimated: true },
      blockII: { points: 204, estimated: false },
      total: 615,
      grade: Option.some(22),
    });

    expect(exams(entered)).toEqual(["ma 11", "bi 10", "en 12", "ge 8", "de 10"]);
  });

  it("fails § 15 Abs. 3 on the entered results when the estimates passed", () => {
    const subjects = { ...Object.fromEntries(p.map((each) => [each, four(10)])), ku: four(10) };

    expect(project(subjects, p)).toMatchObject({ shortfalls: [], grade: Option.some(23) });

    // Two exams of five at 5 or more, though Block II = 4 × 31 = 124 still passes.
    expect(
      project(subjects, p, new Set(), undefined, { ma: 4, bi: 3, en: 4, ge: 10, de: 10 }),
    ).toMatchObject({
      blockII: { points: 124, estimated: false },
      shortfalls: ["ExamsBelowFive"],
      grade: Option.none(),
    });
  });

  it("is exact in Block I once four Halbjahre hold Gesamtnoten, and brings in up to 36 results where more raise it", () => {
    const others = Object.fromEntries(
      ["ph", "ku", "pw", "wn"].map((subject, index) => [
        subject,
        index === 0 ? [12, 12, 3, 3] : four(12),
      ]),
    );

    // 2 × 40 + 2 × 40 + 3 × 40 = 280. Twelve 12s make 424, and all fourteen 40 × 448 ÷ 42 =
    // 426,7, so 427. A 3 as the 35th result would lower it.
    expect(
      project({ ...Object.fromEntries(p.map((each) => [each, four(10)])), ...others }, p),
    ).toMatchObject({
      blockI: { points: 427, estimated: false },
      blockII: { points: 200, estimated: true },
      total: 627,
      grade: Option.some(21),
      shortfalls: [],
      counted: 34,
      halbjahre: 4,
    });
  });

  it("marks Block I as estimated while one Halbjahr's Stand is", () => {
    const subjects = {
      ...Object.fromEntries(p.map((each) => [each, four(10)])),
      ku: four(10),
      mu: four(10),
      sp: four(10),
    };

    expect(project(subjects, p, new Set(["de@3"]))).toMatchObject({
      blockI: { points: 400, estimated: true },
    });
  });

  it("counts a repeated Jahrgang's Halbjahre from its last attempt, since the first one's don't count", () => {
    const repeated = Object.fromEntries([...p, "ku"].map((each) => [each, [10, 10, 0, 0, 10, 10]]));

    expect(project(repeated, p, new Set(), [12, 12, 13, 13, 13, 13])).toMatchObject({
      blockI: { points: 400 },
      shortfalls: [],
    });

    // One Halbjahr into the repeat, the first attempt's second Halbjahr counts no more.
    const once = Object.fromEntries([...p, "ku"].map((each) => [each, [10, 0, 10]]));

    expect(project(once, p, new Set(), [12, 12, 12])).toMatchObject({
      blockI: { points: 400 },
      shortfalls: [],
      halbjahre: 1,
    });

    // The first attempt is known by its second Halbjahr alone.
    const late = Object.fromEntries([...p, "ku"].map((each) => [each, [0, 10, 10]]));

    expect(project(late, p, new Set(), [12, 12, 12], {}, new Map(), 1)).toMatchObject({
      blockI: { points: 400 },
      shortfalls: [],
      halbjahre: 2,
    });
  });

  it("rounds an exact half of Block I up, though the means behind it recur", () => {
    // P1 to P4 each make 10 in three Halbjahre and P5 12, so P is 80 + 16 = 96 in thirds. The
    // eight others make 81, so 12 · 81 ÷ 8 = 121,5, and Block I is 217,5.
    const subjects = {
      ...Object.fromEntries(p.slice(0, 4).map((each) => [each, [3, 3, 4]])),
      de: [4, 4, 4],
      ku: [10, 10, 10],
      mu: [10, 10, 11],
      sp: [10, 10],
    };

    expect(project(subjects, p)).toMatchObject({ blockI: { points: 218 } });
  });

  it("names every rule of § 15 Abs. 2 and 3 a weak projection breaks, and gives no grade", () => {
    expect(
      project({ ...Object.fromEntries(p.map((each) => [each, four(4)])), ku: four(4) }, p),
    ).toMatchObject({
      blockI: { points: 160, estimated: true },
      blockII: { points: 80, estimated: true },
      total: 240,
      grade: Option.none(),
      shortfalls: ["BelowFive", "FirstThreeBelowFive", "BlockI", "ExamsBelowFive", "BlockII"],
      halbjahre: 4,
    });

    // Outside P1 to P5 a 0 stays out, as the student would leave it.
    expect(project({ ...mathsAndScience, ph: [7, 0, 8] }, p)).toMatchObject({
      shortfalls: [],
    });

    expect(project({ ...mathsAndScience, ge: [8, 0, 7] }, p)).toMatchObject({
      shortfalls: ["ZeroPoints"],
      grade: Option.none(),
    });
  });

  it("asks for the Prüfungsfächer still unmarked, and keeps the marked ones' exams in reach", () => {
    expect(exams(project(mathsAndScience, ["ma", "bi"], new Set(), undefined, { ma: 12 }))).toEqual(
      ["ma 12", "bi ≈ 10"],
    );

    expect(project(mathsAndScience, ["ma", "bi"])).toEqual(
      Abitur.Projection.Unmarked({ missing: [3, 4, 5], exams: expect.any(Array) }),
    );
  });

  it("waits for a Prüfungsfach without a result, and for a first other result", () => {
    expect(project({ ...mathsAndScience, ge: [] }, p)).toEqual(
      Abitur.Projection.Waiting({
        subjects: [{ examSubject: 4, subject: "ge" }],
        required: [],
        others: false,
        exams: expect.any(Array),
        gaps: [],
      }),
    );

    expect(project({ ma: [11], bi: [9], en: [13], ge: [8], de: [10] }, p)).toEqual(
      Abitur.Projection.Waiting({
        subjects: [],
        required: [],
        others: true,
        exams: expect.any(Array),
        gaps: [],
      }),
    );
  });

  it("lists the exams while it waits, so their results can be entered before every Stand is", () => {
    const waiting = project({ ma: [11, 12], ge: [] }, p, new Set(), undefined, { ma: 13, ge: 9 });

    expect(waiting._tag).toBe("Waiting");
    expect(exams(waiting)).toEqual(["ma 13", "bi ≈ –", "en ≈ –", "ge 9", "de ≈ –"]);
  });
});

describe("Abitur.project under Anlage 3", () => {
  const kinds = new Map<string, Subject.Kind>([
    ["ma", "Mathematics"],
    ["bi", "Biology"],
    ["ch1", "Chemistry"],
    ["ch23", "Chemistry"],
    ["ph", "Physics"],
    ["if", "ComputerScience"],
    ["en", "English"],
    ["fr", "French"],
    ["sn", "Spanish"],
    ["de", "German"],
    ["ge", "History"],
    ["pw", "Politics"],
    ["ek", "Geography"],
    ["wn", "Ethics"],
    ["ku", "Art"],
    ["ds", "Drama"],
    ["sf", "Seminar"],
    ["sp", "Sport"],
    ["st", "Sport"],
  ]);

  const checked = (
    subjects: Readonly<Record<string, Results>>,
    marked: ReadonlyArray<string> = p,
  ) => project(subjects, marked, new Set(), undefined, {}, kinds);

  // P1 Mathematik and P2 Biologie make the mathematisch-naturwissenschaftliche Schwerpunkt, and
  // their 2 × 80 with P3 to P5's 3 × 40 make 280. Each row of Anlage 3 they leave has a subject.
  const exam = Object.fromEntries(p.map((each) => [each, four(10)]));

  it("counts a second science the Schwerpunkt requires, though its results are the weakest", () => {
    const subjects = {
      ...exam,
      ph: four(4),
      ku: four(12),
      pw: [12, 12],
      wn: [12, 12],
      sf: [12, 12],
    };

    // The best twelve would be ten 12s and two of Physik's 4s: 128, so 408. Anlage 3 takes all
    // four 4s with Kunst, Politik-Wirtschaft, Werte und Normen and Seminarfach twice: 112. The
    // other two Kunst results make 34 results: 40 × (280 + 112 + 24) ÷ 42 = 396,2.
    expect(project(subjects, p)).toMatchObject({ blockI: { points: 408 } });

    expect(checked(subjects)).toMatchObject({
      blockI: { points: 396, estimated: false },
      counted: 34,
      unmet: [],
      shortfalls: [],
      schwerpunkt: Option.some("Sciences"),
      unchecked: [],
      assumptions: [],
    });
  });

  // Physik, Kunst, Politik-Wirtschaft, Werte und Normen and Seminarfach as Anlage 3 asks: 36 + 88.
  const required = { ph: four(9), ku: [11, 11], pw: [11, 11], wn: [11, 11], sf: [11, 11] };

  it("counts at most three Halbjahre of Sport outside the Prüfungsfächer, from two Sportarten", () => {
    // Three 15s raise Block I to 40 × (280 + 124 + 45) ÷ 43 = 417,7. All four would make 422.
    expect(checked({ ...exam, ...required, sp: four(15) })).toMatchObject({
      blockI: { points: 418, estimated: true },
      counted: 35,
      unmet: [],
      assumptions: ["Sportarten"],
    });

    expect(project({ ...exam, ...required, sp: four(15) }, p)).toMatchObject({
      blockI: { points: 428 },
    });

    // As P4, Sport counts its four Halbjahre, each Sporttheorie's and practice's 1:1 and rounded,
    // so 4 × 13, and Sporttheorie never beside it. Geschichte joins the others, 146: 40 × (292 +
    // 146) ÷ 42 = 417,1.
    const { ge: _, ...withoutHistory } = exam;

    expect(
      checked({ ...withoutHistory, sp: four(10), ge: [11, 11], ...required, st: four(15) }, [
        "ma",
        "bi",
        "en",
        "sp",
        "de",
      ]),
    ).toMatchObject({ blockI: { points: 417 }, counted: 34, assumptions: [] });
  });

  it("counts two Seminarfach results, and says the Facharbeit's Halbjahr may be one left out", () => {
    const subjects = {
      ...exam,
      ph: four(9),
      ku: four(13),
      pw: four(13),
      wn: four(13),
      sf: [7, 6, 5],
    };

    // Without Anlage 3 the best twelve are 13s: 436. With it the Seminarfach's 7 and 6 join
    // Physik's 36 and two 13s each of the others, 127, and four more 13s raise it to 36 results:
    // 40 × (280 + 127 + 52) ÷ 44 = 417,3.
    expect(project(subjects, p)).toMatchObject({ blockI: { points: 436 } });

    expect(checked(subjects)).toMatchObject({
      blockI: { points: 417, estimated: true },
      counted: 36,
      assumptions: ["Facharbeit"],
    });

    // A Facharbeit of 0 points may not count, so its Halbjahr is the one in doubt.
    expect(checked({ ...subjects, sf: [11, 11, 0] })).toMatchObject({
      assumptions: ["Facharbeit"],
    });

    expect(checked({ ...subjects, sf: [10, 10, 10, 2] })).toMatchObject({
      assumptions: ["Facharbeit"],
    });

    expect(checked({ ...subjects, sf: [7, 6] })).toMatchObject({ assumptions: [] });
  });

  it("fails the Abitur on a row the subjects can't meet, and names the Halbjahre missing", () => {
    const { sf: _, ...withoutSeminar } = required;

    expect(checked({ ...exam, ...withoutSeminar })).toMatchObject({
      unmet: [{ requirement: "Seminar", missing: 2 }],
      shortfalls: [],
      grade: Option.none(),
    });

    // Biologie is P2, so nothing is left for the second science.
    expect(checked({ ...exam, ...required, ph: [] })).toMatchObject({
      unmet: [{ requirement: "SecondScience", missing: 4 }],
      grade: Option.none(),
    });

    // Physik's 0 in the fourth Halbjahr may not count, and a fourth Halbjahr without Physik
    // brings none. Chosen and still without a Stand, Physik's mean fills it.
    expect(checked({ ...exam, ...required, ph: [9, 9, 9, 0] })).toMatchObject({
      unmet: [{ requirement: "SecondScience", missing: 1 }],
      grade: Option.none(),
    });

    expect(checked({ ...exam, ...required, ph: [9, 9, 9] })).toMatchObject({
      unmet: [{ requirement: "SecondScience", missing: 1 }],
    });

    expect(checked({ ...exam, ...required, ph: [9, 9, 9, null] })).toMatchObject({
      unmet: [],
      blockI: { estimated: true },
    });

    // Footnote 4: Darstellendes Spiel in one Halbjahr and Kunst in the next are two subjects.
    const { ku: _ku, ...withoutArt } = required;

    expect(checked({ ...exam, ...withoutArt, ds: [12], ku: [undefined, 12] })).toMatchObject({
      unmet: [{ requirement: "Arts", missing: 1 }],
    });

    // Kunst chosen only in the last Halbjahr can't bring two results, so the row fails.
    expect(
      checked({ ...exam, ...withoutArt, ku: [undefined, undefined, undefined, null] }),
    ).toMatchObject({ unmet: [{ requirement: "Arts", missing: 1 }] });
  });

  it("fails the Abitur when a recorded Halbjahr's courses leave out a Prüfungsfach, and names it", () => {
    // Biologie, P2, isn't among the first Halbjahr's courses, so it can't have four results. A
    // course without a kind beside it can't be Biologie, which has one.
    expect(checked({ ...exam, ...required, bi: [undefined, 10, 10, 10], xx: [10] })).toMatchObject({
      gaps: [{ examSubject: 2, subject: "bi", halbjahre: ["1. Halbjahr"] }],
      grade: Option.none(),
    });

    // Without a Stand in any Halbjahr, the card still waits for one, and names the gap as well.
    expect(checked({ ...exam, ...required, bi: [undefined, null, null, null], xx: [10] })).toEqual(
      Abitur.Projection.Waiting({
        subjects: [{ examSubject: 2, subject: "bi" }],
        required: [],
        others: false,
        exams: expect.any(Array),
        gaps: [{ examSubject: 2, subject: "bi", halbjahre: ["1. Halbjahr"] }],
      }),
    );

    // Chosen without a Stand yet, or in a Halbjahr still to come, it may still get one.
    const chosen = checked({ ...exam, ...required, bi: [null, 10, 10, 10] });

    expect(chosen).toMatchObject({ gaps: [] });
    expect(chosen._tag === "Projected" && Option.isSome(chosen.grade)).toBe(true);

    expect(
      checked({ ...exam, ...required, bi: [10, undefined, 10, 10], de: [10, 10, undefined, 10] }),
    ).toMatchObject({
      gaps: [
        { examSubject: 2, subject: "bi", halbjahre: ["2. Halbjahr"] },
        { examSubject: 5, subject: "de", halbjahre: ["3. Halbjahr"] },
      ],
    });

    // A P4 without a kind may be the same Fach as another course without one, as Chemie is under
    // two codes, so a Halbjahr with such a course can't be told to lack it.
    const { ge: _, ...withoutHistory } = exam;

    expect(
      checked(
        { ...withoutHistory, ...required, wi: [10, undefined, 10, 10], wi2: [undefined, 10] },
        ["ma", "bi", "en", "wi", "de"],
      ),
    ).toMatchObject({ gaps: [] });
  });

  it("counts a Fach's results under every code a school gives it, as one subject", () => {
    // Chemie is CH1 in Jahrgang 12 and CH23 in 13: P2's four results, and no second science.
    const { bi: _, ...withoutBiology } = exam;

    const projection = checked(
      {
        ...withoutBiology,
        ch1: [10, 10],
        ch23: [undefined, undefined, 10, 10],
        ...required,
        ph: [],
      },
      ["ma", "ch1", "en", "ge", "de"],
    );

    expect(projection).toMatchObject({ unmet: [{ requirement: "SecondScience", missing: 4 }] });
    expect(exams(projection)).toEqual(["ma ≈ 10", "ch1 ≈ 10", "en ≈ 10", "ge ≈ 10", "de ≈ 10"]);
  });

  it("waits for a chosen subject a row needs before it counts the row as unmet", () => {
    const waiting = Abitur.Projection.Waiting({
      subjects: [],
      required: ["ph"],
      others: false,
      exams: expect.any(Array),
      gaps: [],
    });

    // In the first Halbjahr, Physik without a Stand can still bring its four results.
    const first = { ...Object.fromEntries(p.map((each) => [each, [10]])), pw: [10], wn: [10] };

    expect(checked({ ...first, ku: [11], sf: [11], ph: [null] })).toEqual(waiting);

    // Chemie's 3s would meet the row and fail § 15 Abs. 3 with eight results under 5, so the
    // card waits for Physik instead.
    expect(checked({ ...first, ku: [4], sf: [4], ch1: [3], ph: [null] })).toEqual(waiting);
  });

  it("counts two Stände of one Fach in a Halbjahr at their mean, rounded once both are final", () => {
    const { de: _, ...withoutGerman } = exam;

    const sport = (practice: Results, theory: Results, estimated?: ReadonlySet<string>) =>
      project(
        { ...withoutGerman, sp: practice, st: theory, de: four(10), ...required },
        ["ma", "bi", "en", "ge", "sp"],
        estimated,
        undefined,
        {},
        kinds,
      );

    // EB-VO-GO Nr. 7.7: Sporttheorie and Sportpraxis 1:1, a half rounded up.
    expect(exams(sport(four(7), four(8)))).toEqual([
      "ma ≈ 10",
      "bi ≈ 10",
      "en ≈ 10",
      "ge ≈ 10",
      "sp ≈ 8",
    ]);

    expect(sport(four(10), four(10))).toMatchObject({ blockI: { estimated: false } });

    // Sporttheorie chosen without a Stand yet leaves the Halbjahr's result to come.
    expect(sport(four(10), [10, 10, 10, null])).toMatchObject({ blockI: { estimated: true } });

    // While one of them is an estimate, the mean stays unrounded.
    expect(exams(sport(four(7), four(8), new Set(["st@3"])))).toContain("sp ≈ 7.9");
  });

  it("checks only part of Anlage 3 while a subject with a result has no kind", () => {
    const { sf: _, ...withoutSeminar } = required;

    // The course without a subject could be the Seminarfach, so nothing counts as unmet.
    expect(checked({ ...exam, ...withoutSeminar, "course-7": [11, 11] })).toMatchObject({
      unmet: [],
      unchecked: ["course-7"],
      grade: Option.some(23),
    });
  });

  it("fails the Abitur when Anlage 3 asks more than 36 results of the Prüfungsfächer", () => {
    // Mathematik and Informatik leave Englisch, a science and Geschichte to Anlage 3 too: 18.
    expect(
      checked(
        {
          ma: four(10),
          if: four(10),
          ek: four(10),
          de: four(10),
          sp: four(10),
          en: four(10),
          bi: four(10),
          ge: [10, 10],
          ...required,
        },
        ["ma", "if", "ek", "de", "sp"],
      ),
    ).toMatchObject({ counted: 38, shortfalls: ["MoreThan36"], grade: Option.none() });
  });

  it("says when a second language of which fewer than two Halbjahre count may be a new one", () => {
    expect(checked({ ...exam, ...required, ku: four(13), sn: [6, 6] })).toMatchObject({
      assumptions: ["NewLanguage"],
    });

    expect(checked({ ...exam, ...required, ku: four(13), sn: [14, 14] })).toMatchObject({
      assumptions: [],
    });
  });

  it("asks for the rows of the Schwerpunkt that P1 and P2 make", () => {
    const { ph: _, ...rest } = required;

    // Englisch and Französisch: the sprachliche Schwerpunkt needs no second science, and P2
    // meets its second language. Mathematik as P3 leaves Biologie for the one science.
    expect(
      checked({ ...exam, ...rest, fr: four(10), bi: four(10) }, ["en", "fr", "ma", "ge", "de"]),
    ).toMatchObject({ schwerpunkt: Option.some("Languages"), unmet: [] });

    // Geschichte and Englisch with Erdkunde as P3: footnote 9 drops Politik-Wirtschaft, and
    // footnote 8 asks for two results of a further language or science.
    const { pw: __, ...social } = rest;

    expect(
      checked({ ...exam, ...social, ek: four(10), bi: four(10) }, ["ge", "en", "ek", "ma", "de"]),
    ).toMatchObject({
      schwerpunkt: Option.some("SocialSciences"),
      unmet: [{ requirement: "Further", missing: 2 }],
    });

    // Mathematik and Deutsch make none, and neither does Darstellendes Spiel with Mathematik.
    expect(
      checked({ ...exam, ...rest, bi: four(10) }, ["ma", "de", "en", "ge", "bi"]),
    ).toMatchObject({ schwerpunkt: Option.none(), unmet: [] });

    expect(
      checked({ ...exam, ...rest, ds: four(10), bi: four(10) }, ["ds", "ma", "en", "ge", "de"]),
    ).toMatchObject({ schwerpunkt: Option.none() });
  });
});

describe("Abitur.belowFiveAllowed", () => {
  it("allows 6 results under 5 points of 32 to 34, and 7 of 35 or 36", () => {
    expect([32, 33, 34, 35, 36].map(Abitur.belowFiveAllowed)).toEqual([6, 6, 6, 7, 7]);
  });
});

describe("Abitur.grade", () => {
  // Anlage 2's table, by the lowest total of each Durchschnittsnote from 3,9 to 1,0.
  const lowest = [
    301, 319, 337, 355, 373, 391, 409, 427, 445, 463, 481, 499, 517, 535, 553, 571, 589, 607, 625,
    643, 661, 679, 697, 715, 733, 751, 769, 787, 805, 823,
  ];

  it("follows the table from 300 to 900 points, and has no grade below 300", () => {
    expect(Abitur.grade(299)).toEqual(Option.none());
    expect(Abitur.grade(300)).toEqual(Option.some(40));
    expect(Abitur.grade(900)).toEqual(Option.some(10));

    lowest.forEach((total, index) => {
      expect([Abitur.grade(total - 1), Abitur.grade(total)]).toEqual([
        Option.some(40 - index),
        Option.some(39 - index),
      ]);
    });
  });
});

import { describe, expect, it } from "@effect/vitest";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import { Abitur } from "./Abitur.ts";

// The first case is the research's example 7.3 (D84): the mathematisch-naturwissenschaftliche
// Profil after three Halbjahre, every result an entered Gesamtnote.

/** A subject's results by Halbjahr; `undefined` where it has none. */
type Results = ReadonlyArray<number | undefined>;

/** `estimated` names the estimated results as `subject@index`, `levels` each Halbjahr's Jahrgang. */
const halbjahre = (
  subjects: Readonly<Record<string, Results>>,
  estimated: ReadonlySet<string>,
  levels: ReadonlyArray<number>,
): Abitur.Input["halbjahre"] => {
  const count = Math.max(...Object.values(subjects).map((results) => results.length));

  return Array.from({ length: count }, (_, index) => ({
    gradeLevel: levels[index] ?? 13,
    results: new Map(
      Object.entries(subjects).flatMap(([subject, results]) => {
        const result = results[index];

        return result === undefined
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
) =>
  Abitur.project({
    halbjahre: halbjahre(subjects, estimated, levels),
    examSubjects: marks(...marked),
  });

const p = ["ma", "bi", "en", "ge", "de"] as const;

const four = (value: number) => [value, value, value, value];

describe("Abitur.project", () => {
  it("fills the Halbjahre to come with each subject's mean, and the twelfth other result with the others' mean", () => {
    // P1 and P2: 2 × (11 + 12 + 10 + 11) + 2 × (9 + 10 + 11 + 10) = 168. P3 to P5: 38 + 38/3,
    // 24 + 8 and 31 + 31/3 make 124. The other 11 results make 109, and 109/11 the twelfth.
    // Block I = 292 + 118,9 = 411. The exams: 11 + 10 + 12,67 + 8 + 10,33 = 52, so Block II 208.
    expect(project(mathsAndScience, p)).toEqual(
      Abitur.Projection.Projected({
        blockI: { points: 411, estimated: true },
        blockII: 208,
        total: 619,
        grade: Option.some(22),
        shortfalls: [],
        halbjahre: 3,
      }),
    );
  });

  it("is exact in Block I once four Halbjahre hold Gesamtnoten, and counts only the twelve best others", () => {
    const others = Object.fromEntries(
      ["ph", "ku", "pw", "wn"].map((subject, index) => [
        subject,
        index === 0 ? [12, 12, 3, 3] : four(12),
      ]),
    );

    // 2 × 40 + 2 × 40 + 3 × 40 = 280, and twelve 12s are 144. The two 3s stay out.
    expect(
      project({ ...Object.fromEntries(p.map((each) => [each, four(10)])), ...others }, p),
    ).toEqual(
      Abitur.Projection.Projected({
        blockI: { points: 424, estimated: false },
        blockII: 200,
        total: 624,
        grade: Option.some(22),
        shortfalls: [],
        halbjahre: 4,
      }),
    );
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

  it("counts each Jahrgang's latest two Halbjahre, since a repeated year's first results don't count", () => {
    const repeated = Object.fromEntries([...p, "ku"].map((each) => [each, [10, 10, 0, 0, 10, 10]]));

    expect(project(repeated, p, new Set(), [12, 12, 13, 13, 13, 13])).toMatchObject({
      blockI: { points: 400 },
      shortfalls: [],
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
    ).toEqual(
      Abitur.Projection.Projected({
        blockI: { points: 160, estimated: true },
        blockII: 80,
        total: 240,
        grade: Option.none(),
        shortfalls: ["BelowFive", "FirstThreeBelowFive", "BlockI", "ExamsBelowFive", "BlockII"],
        halbjahre: 4,
      }),
    );

    // Outside P1 to P5 a 0 stays out, as the student would leave it.
    expect(project({ ...mathsAndScience, ph: [7, 0, 8] }, p)).toMatchObject({
      shortfalls: [],
    });

    expect(project({ ...mathsAndScience, ge: [8, 0, 7] }, p)).toMatchObject({
      shortfalls: ["ZeroPoints"],
      grade: Option.none(),
    });
  });

  it("asks for the Prüfungsfächer still unmarked", () => {
    expect(project(mathsAndScience, ["ma", "bi"])).toEqual(
      Abitur.Projection.Unmarked({ missing: [3, 4, 5] }),
    );
  });

  it("waits for a Prüfungsfach without a result, and for a first other result", () => {
    expect(project({ ...mathsAndScience, ge: [] }, p)).toEqual(
      Abitur.Projection.Waiting({ subjects: [{ examSubject: 4, subject: "ge" }], others: false }),
    );

    expect(project({ ma: [11], bi: [9], en: [13], ge: [8], de: [10] }, p)).toEqual(
      Abitur.Projection.Waiting({ subjects: [], others: true }),
    );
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

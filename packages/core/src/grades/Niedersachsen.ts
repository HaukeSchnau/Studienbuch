/**
 * Niedersachsen's grade rules in 2026/27. The Oberstufe (VO-GO § 7) gives 0 to 15 points per
 * Halbjahr, and its Kerncurricula put Klausuren at a third to a half. Below it, an IGS grades 1
 * to 6 with Klausuren and the rest "zu etwa gleichen Teilen". The 2028/29 reform isn't law yet.
 */
import * as Option from "effect/Option";
import type { School } from "../school/School.ts";
import type { GradeRules } from "./GradeRules.ts";
import type { WrittenShare } from "./WrittenShare.ts";

export * as Niedersachsen from "./Niedersachsen.ts";

const half: WrittenShare.Ratio = { written: 1, other: 1 };

const third: WrittenShare.Ratio = { written: 1, other: 2 };

/** Jg. 11 is the Einführungsphase, 12 and 13 the Qualifikationsphase, whose results count. */
const firstUpperLevel = 11;

const firstQualifyingLevel = 12;

/**
 * The state's rules for a grade level. In the Qualifikationsphase an average counts P1 and P2
 * twice, as Block I does (D84). Levels below the school's first graded one get reports.
 */
export const rules = (
  gradeLevel: School.GradeLevel,
  settings: GradeRules.Settings,
): GradeRules.Rules => {
  if (gradeLevel >= firstUpperLevel) {
    return {
      scale: "Points",
      defaultShare: half,
      shareRange: Option.some({ min: third, max: half }),
      weighting: gradeLevel >= firstQualifyingLevel ? "BlockI" : "Plain",
    };
  }

  return {
    scale: gradeLevel < (settings.firstGradedLevel ?? 1) ? "Report" : "Marks",
    defaultShare: half,
    shareRange: Option.none(),
    weighting: "Plain",
  };
};

/**
 * The written share: Klausuren to everything else in a course's estimate. Its own module, because
 * the School row holds a school's shares and `GradeRules` reads the School row.
 */
import * as Schema from "effect/Schema";
import { Subject } from "../school/Subject.ts";

export * as WrittenShare from "./WrittenShare.ts";

const Part = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }));

/** Klausuren to everything else, as a teacher announces it: 1:1, 2:3, 1:2. Integers keep it exact. */
export const Ratio = Schema.Struct({ written: Part, other: Part }).check(
  Schema.makeFilter(({ written, other }) => written + other > 0, {
    expected: "a ratio with a part above 0",
  }),
);

export type Ratio = typeof Ratio.Type;

/** A written share the school sets for one subject. */
export const SubjectShare = Schema.Struct({ subjectId: Subject.Id, share: Ratio });

export type SubjectShare = typeof SubjectShare.Type;

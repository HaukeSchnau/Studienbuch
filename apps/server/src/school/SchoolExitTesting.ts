/** A school's exit as the tests of codes and admissions record it. */
import { CivilTime, type School } from "@stu/core";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SchoolExit } from "./SchoolExit.ts";

export * as SchoolExitTesting from "./SchoolExitTesting.ts";

const decodeDay = Schema.decodeEffect(CivilTime.PlainDate);

/** Records that the school ends on 31 July 2027, as instructed on 15 June. */
export const record = Effect.fn("SchoolExitTesting.record")(function* (school: School.Id) {
  return yield* SchoolExit.record(school, {
    choice: "delete",
    instructedOn: yield* Effect.orDie(decodeDay("2027-06-15")),
    endsOn: yield* Effect.orDie(decodeDay("2027-07-31")),
    earlier: false,
    by: "hauke",
  });
});

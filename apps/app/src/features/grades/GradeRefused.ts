import { Grade } from "@stu/core";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Gradebook } from "./Gradebook.ts";

// What a refused grade change was, in one line for its card, built from the command's stored
// arguments and what the device still holds (sync.md, "Refusals stay visible").

export * as GradeRefused from "./GradeRefused.ts";

// The fields a line names, from any of the grade mutators. Each is optional, so an argument shape
// from an older or newer app still gives a line. The mutators' JSON codec stores an absent field
// as `null`, so this reads them with the same codec.
const decodeArgs = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      courseId: Schema.optional(Schema.String),
      value: Schema.optional(Schema.Finite),
    }),
  ),
);

const verbs: ReadonlyMap<string, string> = new Map([
  [Grade.record.name, "Neue Note"],
  [Grade.update.name, "Geändert"],
  [Grade.delete.name, "Gelöscht"],
]);

/** "Neue Note: Mathematik, 12", "Gelöscht: eine Note in Deutsch", "Eine Änderung". */
export const change = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  held: Pick<Gradebook.Source, "courses" | "grades">,
): string => {
  const verb = verbs.get(rejected.name);

  if (verb === undefined) return "Eine Änderung";

  const args = Option.getOrElse(decodeArgs(rejected.args), () => ({
    id: undefined,
    courseId: undefined,
    value: undefined,
  }));

  const grade = held.grades.find((each) => each.id === args.id);
  const courseId = args.courseId ?? grade?.courseId;
  const value = args.value ?? grade?.value;
  const subject = courseId === undefined ? undefined : held.courses.get(courseId)?.subject;

  const what =
    subject === undefined
      ? "eine Note"
      : value === undefined
        ? `eine Note in ${subject}`
        : `${subject}, ${GradeText.value(value)}`;

  return `${verb}: ${what}`;
};

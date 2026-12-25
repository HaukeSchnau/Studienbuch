import { CivilTime, Grade, GradeRules } from "@stu/core";
import { Pickable } from "@stu/domain-ui/calendar/Pickable";
import type { Values } from "@stu/domain-ui/grade/GradeForm";
import type { Graded } from "@stu/domain-ui/grade/GradeOverview";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { DraftBase } from "../../ui/DraftBase.ts";

// The grade sheet's rules: when "Speichern" may run, and what an edit sends. The sheet decodes its
// values with these before it calls a mutator, so an invalid value never reaches the outbox.

export * as GradeInput from "./GradeInput.ts";

/**
 * What the student touched in the sheet, kept across a restart until "Speichern" or "Abbrechen".
 * Fields they didn't touch aren't kept, so they follow the grade as it is now (`values`).
 */
export const Draft = Schema.Struct({
  kind: Schema.optionalKey(GradeRules.Kind),
  value: Schema.optionalKey(Schema.Finite),
  date: Schema.optionalKey(CivilTime.PlainDate),
  note: Schema.optionalKey(Schema.String),
  endOfTerm: Schema.optionalKey(Schema.Boolean),
  base: DraftBase.Base,
});

export type Draft = typeof Draft.Type;

const sameDraft = Schema.toEquivalence(Draft);

/**
 * Whether the draft `now` still holds just what a save submitted. Only then may the save drop it:
 * a value picked after the press would otherwise go without being saved. Its base isn't the
 * student's input.
 */
export const unchangedSince = (submitted: Draft, now: Draft): boolean =>
  sameDraft(Struct.omit(submitted, ["base"]), Struct.omit(now, ["base"]));

/** The draft of a grade's edit, or of a new grade of the course in the term. */
export const draftKey = (id: string | undefined, courseId: string, termId: string) =>
  id ?? `new-${termId}-${courseId}`;

/** A grade as the device holds it, which an edit starts from. */
export interface Current {
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: string | undefined;
  readonly endOfTerm: boolean;
}

/**
 * The sheet's values: the grade as it is now, or a new one dated `firstDay`, with what the student
 * touched over it. A new grade's kind stays unpicked, so a Mitarbeit isn't saved as a Klausur.
 */
export const values = (
  current: Current | undefined,
  touched: Draft,
  firstDay: CivilTime.PlainDate,
): Values => ({
  ...(current === undefined
    ? { kind: null, value: null, date: firstDay, note: "", endOfTerm: false }
    : { ...current, note: current.note ?? "" }),
  ...Struct.omit(touched, ["base"]),
});

/** The grade's text, which another device may have changed since the draft began. */
export const texts = (current: Current | undefined): DraftBase.Texts | undefined =>
  current === undefined ? undefined : { note: current.note ?? "" };

/** Values that decode, ready for `grade.record` or `grade.update`. */
export interface Valid {
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: Grade.Note | undefined;
  /** Only a Gesamtnote is a Zeugnisnote, and only one that is gets the mark. */
  readonly endOfTerm: true | undefined;
}

const decodeNote = Schema.decodeUnknownOption(Grade.Note);

/**
 * The values as the mutator's arguments, or `None` while one is missing or doesn't fit: no kind or
 * value, a value the term's scale doesn't take for the kind, a date outside `days`, or a note too
 * long.
 */
export const decode = (
  values: Values,
  scale: Graded,
  days: Pickable.Days,
): Option.Option<Valid> => {
  const { kind, value, date } = values;

  if (kind === null || value === null || date === null) return Option.none();

  const endOfTerm = kind === "Overall" && values.endOfTerm ? true : undefined;

  if (!GradeRules.accepts(scale, kind, value, endOfTerm) || !Pickable.contains(days, date)) {
    return Option.none();
  }

  const note = values.note.trim() === "" ? Option.some(undefined) : decodeNote(values.note);

  return Option.map(note, (each) => ({ kind, value, date, note: each, endOfTerm }));
};

type Changes = Omit<typeof Grade.update.args.Type, "notebook" | "id">;

/**
 * The fields an edit changes: those the student touched that differ from the grade as it is now.
 * `grade.update` patches what it is given, so a field another device changed while the sheet was
 * open keeps that change (ADR 0020). `null` removes the note.
 */
export const changes = (valid: Valid, current: Current, touched: Draft) => {
  const changed: { -readonly [Field in keyof Changes]?: Changes[Field] } = {};

  if (touched.kind !== undefined && valid.kind !== current.kind) changed.kind = valid.kind;

  if (touched.value !== undefined && valid.value !== current.value) changed.value = valid.value;

  if (touched.date !== undefined && CivilTime.order(valid.date, current.date) !== 0) {
    changed.date = valid.date;
  }

  if (touched.note !== undefined && valid.note !== current.note) {
    changed.note = valid.note ?? null;
  }

  // A kind other than Gesamtnote drops the mark, so it may change without being touched.
  if ((valid.endOfTerm ?? false) !== current.endOfTerm)
    changed.endOfTerm = valid.endOfTerm ?? false;

  return changed;
};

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

/** A grade as the student saw it when they decided to delete or replace it. */
const Seen = Schema.Struct({ id: Schema.String, note: Schema.optional(Schema.String) });

export type Seen = typeof Seen.Type;

/**
 * What the student touched in the sheet, kept across a restart until "Speichern" or "Abbrechen".
 * Fields they didn't touch aren't kept, so they follow the grade as it is now (`values`).
 */
export const Draft = Schema.Struct({
  /** The course picked in the sheet, where it opened without one. */
  course: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(GradeRules.Kind),
  value: Schema.optionalKey(Schema.Finite),
  /** The scale `value` was picked on. 5 points aren't the mark 5 once the Jahrgang is corrected. */
  scale: Schema.optionalKey(GradeRules.Graded),
  date: Schema.optionalKey(CivilTime.PlainDate),
  note: Schema.optionalKey(Schema.String),
  endOfTerm: Schema.optionalKey(Schema.Boolean),
  base: DraftBase.Base,
  /**
   * The grades of the same day and kind the student chose to replace. Older builds kept their ids as
   * `replaces`: under that name such a draft wouldn't decode, and the grade being entered would go.
   */
  replacing: Schema.optionalKey(Schema.Array(Seen)),
});

export type Draft = typeof Draft.Type;

/** Whether nothing was begun, or what was is entered or discarded. */
export const isEmpty = (draft: Draft) => Object.keys(draft).length === 0;

/**
 * What the student picked after a save's press (`DraftBase.typedSince`). A value keeps the scale it was
 * picked on, and all of it the course picked in the sheet, or the next course's sheet would take it
 * (`heir`). Without anything typed, a course or a choice to replace is nothing to keep.
 */
export const typedSince = (submitted: Draft, now: Draft, saved: boolean): Draft => {
  const typed = DraftBase.typedSince(submitted, now, saved);

  if (Object.keys(Struct.omit(typed, ["course", "scale", "replacing"])).length === 0) return {};

  const kept =
    typed.value === undefined || now.scale === undefined
      ? Struct.omit(typed, ["scale"])
      : { ...typed, scale: now.scale };

  return now.course === undefined ? kept : { ...kept, course: now.course };
};

/** The draft of a grade's edit, or of a new grade in the term, of the course or of one still to pick. */
export const draftKey = (id: string | undefined, courseId: string | undefined, termId: string) =>
  id ?? `new-${termId}-${courseId ?? ""}`;

/** A grade as the device holds it, which an edit starts from. */
export interface Current {
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: string | undefined;
  readonly endOfTerm: boolean;
}

/**
 * The value where the scale takes it for the kind. A half the kind doesn't take becomes whole, and a
 * value from another scale is none, so the student picks it again.
 */
const fitted = (
  scale: Graded,
  { kind, value, endOfTerm }: Pick<Values, "kind" | "value" | "endOfTerm">,
): number | null => {
  // Until a kind is picked, any the scale knows for one that takes halves.
  const takes = (each: number) =>
    GradeRules.accepts(scale, kind ?? "Oral", each, kind === "Overall" && endOfTerm);

  if (value === null) return null;

  const whole = Math.floor(value);

  return takes(value) ? value : takes(whole) ? whole : null;
};

/** How long before the term's end a teacher announces what will stand in the Zeugnis. */
const zeugnisDays = 28;

/**
 * The sheet's values: the grade as it is now, or a new one dated `firstDay` with no kind yet, and over
 * it what the student touched, as far as that still fits a corrected Jahrgang or another device's
 * change. An `Overall` they haven't placed is a Zwischenstand with a half or `zeugnisDays` before `end`.
 */
export const values = (
  current: Current | undefined,
  touched: Draft,
  {
    scale,
    days,
    firstDay,
    end,
  }: {
    readonly scale: Graded;
    readonly days: Pickable.Days;
    readonly firstDay: CivilTime.PlainDate;
    /** The term's last school day (`Gradebook.TermBook.lastSchoolDay`). */
    readonly end: CivilTime.PlainDate;
  },
): Values => {
  const { scale: picked, value, ...fields } = Struct.omit(touched, ["base", "course", "replacing"]);

  const held: Values = {
    ...(current === undefined
      ? { kind: null, value: null, date: firstDay, note: "", endOfTerm: false }
      : { ...current, note: current.note ?? "" }),
    ...fields,
  };

  const picks = value !== undefined && (picked === undefined || picked === scale);

  const date =
    held.date !== null && Pickable.contains(days, held.date)
      ? held.date
      : (current?.date ?? firstDay);

  const entered = picks ? value : held.value;
  const isWhole = entered === null || Number.isInteger(entered);

  const placed =
    current?.kind === "Overall" ? current.endOfTerm : CivilTime.daysUntil(date, end) <= zeugnisDays;

  // A half the student picks wins over their own mark, which comes back once the half goes.
  const endOfTerm = picks && !isWhole ? false : (touched.endOfTerm ?? (isWhole && placed));

  return { ...held, date, endOfTerm, value: fitted(scale, { ...held, endOfTerm, value: entered }) };
};

/** The grade's text, which another device may have changed since the draft began. */
export const texts = (current: Current | undefined): DraftBase.Texts | undefined =>
  current === undefined ? undefined : { note: current.note ?? "" };

/**
 * The course's grades that a new one would share its day and kind with. The student then keeps both
 * or replaces them. One on another scale doesn't count in the term, so it isn't in question.
 */
export const sameDay = <Entry extends Current & { readonly otherScale: Graded | undefined }>(
  { kind, date, endOfTerm }: Pick<Values, "kind" | "date" | "endOfTerm">,
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> =>
  kind === null || date === null
    ? []
    : entries.filter(
        (entry) =>
          entry.otherScale === undefined &&
          Grade.alike(entry, { kind, date, endOfTerm: kind === "Overall" && endOfTerm }),
      );

/**
 * The draft with `changes`. An edit keeps the text it began from. The choice to replace belongs to the
 * day and kind `shown`: once those change, the student chooses anew, and keeping both is the default
 * again. Tapping the same ones changes nothing.
 */
export const change = (
  touched: Draft,
  changes: Omit<Draft, "course" | "replacing" | "scale" | "base">,
  shown: Values,
  current: Current | undefined,
): Draft => {
  const { kind, date, endOfTerm } = shown;

  const stays =
    kind !== null &&
    date !== null &&
    Grade.alike({ kind, date, endOfTerm }, { kind, date, endOfTerm, ...changes });

  return DraftBase.touch(
    stays ? touched : Struct.omit(touched, ["replacing"]),
    changes,
    texts(current),
  );
};

/** The course picked in a sheet that opened without one, while the student still takes it. */
export const picked = <A extends { readonly id: string; readonly chosen: boolean }>(
  { course }: Pick<Draft, "course">,
  courses: ReadonlyArray<A>,
): A | undefined => courses.find(({ id, chosen }) => chosen && id === course);

/**
 * The course that takes over what was begun in a sheet without one: the picked course, else the one whose
 * sheet opens. None while the student doesn't take the picked one, or another course's sheet would show
 * its grade: the draft waits for the course, or for another pick in its own sheet.
 */
export const heir = (
  begun: Draft,
  courses: ReadonlyArray<{ readonly id: string; readonly chosen: boolean }>,
  opened: string,
): Option.Option<string> =>
  begun.course === undefined
    ? Option.some(opened)
    : Option.map(Option.fromNullishOr(picked(begun, courses)), ({ id }) => id);

/** The draft with another course, whose grades of the day are others to keep or replace. */
export const pick = (touched: Draft, course: string): Draft =>
  touched.course === course ? touched : { ...Struct.omit(touched, ["replacing"]), course };

/**
 * Whether the student chose to replace `found`. The choice holds for the grades they saw, so one that
 * another device adds to the day asks again, and so does one whose topic it changes.
 */
export const isReplacing = ({ replacing = [] }: Draft, found: ReadonlyArray<Seen>) =>
  found.length > 0 &&
  found.every(({ id, note }) => replacing.some((each) => each.id === id && each.note === note));

/** Values that decode, ready for `grade.add` or `grade.update`. */
export interface Valid {
  readonly kind: GradeRules.Kind;
  readonly value: number;
  readonly date: CivilTime.PlainDate;
  readonly note: Grade.Note | undefined;
  /** Only an `Overall` stands in the Zeugnis, and only one that does gets the mark. */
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

  // Also without a touch: a kind that takes no half makes the grade's own value whole (`values`).
  if (valid.value !== current.value) changed.value = valid.value;

  if (touched.date !== undefined && CivilTime.order(valid.date, current.date) !== 0) {
    changed.date = valid.date;
  }

  if (touched.note !== undefined && valid.note !== current.note) {
    changed.note = valid.note ?? null;
  }

  // A kind other than `Overall` drops the mark, and a half too, so it may change without being touched.
  if ((valid.endOfTerm ?? false) !== current.endOfTerm)
    changed.endOfTerm = valid.endOfTerm ?? false;

  return changed;
};

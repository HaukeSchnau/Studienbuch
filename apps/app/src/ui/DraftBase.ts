import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// A sheet's draft lies over the entry as it is now. When the entry's text changed since the student
// began typing, as on another device, saving would replace a text they never saw. So the draft keeps
// what each text field held when they began.

export * as DraftBase from "./DraftBase.ts";

/** The fields of a sheet that hold text of the student's own. */
const fields = ["title", "description", "note"] as const;

export type Field = (typeof fields)[number];

/** Text by field: an entry's as it is now, an empty one as "". */
export type Texts = { readonly [name in Field]?: string };

/** The draft's field for it: the entry's text as the student first touched the field. */
export const Base = Schema.optionalKey(
  Schema.Struct({
    title: Schema.optionalKey(Schema.String),
    description: Schema.optionalKey(Schema.String),
    note: Schema.optionalKey(Schema.String),
  }),
);

interface Based extends Texts {
  readonly base?: Texts;
}

const pick = (text: (field: Field) => string | undefined): Texts =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const found = text(field);

      return found === undefined ? [] : [[field, found] as const];
    }),
  );

/** `draft` with `changes`, keeping what each text field held if this is its first touch. */
export const touch = <D extends Based>(
  draft: D,
  changes: Partial<D>,
  now: Texts | undefined,
): D => {
  const first = pick((field) =>
    changes[field] === undefined || draft[field] !== undefined ? undefined : now?.[field],
  );

  return Object.keys(first).length === 0
    ? { ...draft, ...changes }
    : { ...draft, ...changes, base: { ...draft.base, ...first } };
};

/**
 * The entry's texts that changed since the student began typing in their field. Not a text that is
 * gone, nor one that says what the student typed.
 */
export const newer = (draft: Based, now: Texts | undefined): Texts =>
  pick((field) => {
    const text = now?.[field];
    const began = draft.base?.[field];

    return text === "" || began === undefined || began === text || draft[field] === text
      ? undefined
      : text;
  });

/** "Den anderen Text nehmen": the field follows the entry again. */
export const take = <D extends Based>(draft: D, field: Field) => ({
  ...Struct.omit(draft, [field]),
  base: Struct.omit(draft.base ?? {}, [field]),
});

/** "So lassen": the student saw the newer text and keeps theirs. */
export const keep = <D extends Based>(draft: D, field: Field, now: Texts | undefined) => ({
  ...draft,
  base: { ...draft.base, [field]: now?.[field] ?? "" },
});

/**
 * The base of what was `typed` after a save: what the save wrote, else what the field began from,
 * which in a new entry was nothing.
 */
export const since = (submitted: Based, now: Based, typed: Texts): { readonly base?: Texts } => {
  const base = pick((field) =>
    typed[field] === undefined ? undefined : (submitted[field] ?? now.base?.[field] ?? ""),
  );

  return Object.keys(base).length === 0 ? {} : { base };
};

/**
 * What the student changed after the press that submitted `submitted`. The draft keeps only this: a
 * saved field that stayed touched would overwrite another device's newer value at the next save, or
 * enter the same thing twice. Empty once the draft may go.
 */
export const changedSince = <D extends object>(submitted: D, now: D): Partial<D> => {
  const changed: Partial<D> = { ...now };

  for (const field in now) if (Equal.equals(now[field], submitted[field])) delete changed[field];

  return changed;
};

/**
 * {@link changedSince} with the base of its texts, which isn't input of the student's own. A save that
 * was refused (`saved` false) wrote nothing, so the texts keep the base they had.
 */
export const typedSince = <D extends Based>(submitted: D, now: D, saved: boolean) => {
  const typed = Struct.omit(changedSince(submitted, now), ["base"]);

  return { ...typed, ...since(saved ? submitted : {}, now, typed) };
};

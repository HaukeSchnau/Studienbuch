/**
 * What the source store keeps of a text a school wrote into its plan: whether one was there and what the
 * import may show of it, never its words, which can name somebody. An import from the store makes the same
 * rows as one from WebUntis's own answer.
 */
import { type TimetableEntry, TimetableEntrySchema } from "@schnau/webuntis-api/schemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Policy } from "./corpus/Policy.ts";
import { ExamWord } from "./ExamWord.ts";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { WrittenBeside } from "./WrittenBeside.ts";

export * as PlanText from "./PlanText.ts";

/** In place of a substitution text no row may show, and of a text elsewhere that repeats it. */
export const substitution = "Text";

/** In place of any other text. */
export const other = "Notiz";

/** The words that stand in the store for a text, besides the profile's stock phrases. */
export const placeholders: ReadonlyArray<string> = [substitution, other, ...ExamWord.all];

const decodeEntry = Schema.decodeUnknownOption(TimetableEntrySchema);

const isEntry = (value: Policy.JsonObject) =>
  Object.hasOwn(value, "duration") && Object.hasOwn(value, "position1");

/** Of a text outside every entry, such as an exam's own, nothing is kept: no row reads one. */
const nothing = "";

const keptOf = (profile: SchoolProfile.SchoolProfile, entry: TimetableEntry, text: string) => {
  const { comparable } = SchoolProfile;

  // A sign or a teacher's short name says nothing the entry doesn't.
  if (!WrittenBeside.hasWords(entry, [text])) return nothing;

  const word = entry.type === "EXAM" ? ExamWord.of(text) : Option.none();

  return Option.getOrElse(
    Option.orElse(SchoolProfile.stockPhrase(profile, text), () => word),
    () => (comparable(text) === comparable(entry.substitutionText ?? "") ? substitution : other),
  );
};

/** What the store keeps of `text`, whose field stands in `ancestors`, from the innermost out. */
export const kept = (profile: SchoolProfile.SchoolProfile) => {
  const decoded = new WeakMap<Policy.JsonObject, Option.Option<TimetableEntry>>();

  return (text: string, ancestors: ReadonlyArray<Policy.JsonObject>): string => {
    const raw = ancestors.find(isEntry);

    if (raw === undefined) return nothing;

    const entry = decoded.get(raw) ?? decodeEntry(raw);

    decoded.set(raw, entry);

    // One that doesn't decode fails the read as a whole (`Policy.Read.decodes`).
    return Option.match(entry, {
      onNone: () => nothing,
      onSome: (each) => keptOf(profile, each, text),
    });
  };
};

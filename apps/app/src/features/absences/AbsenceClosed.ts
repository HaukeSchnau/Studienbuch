import type { AbsenceInput } from "./AbsenceInput.ts";

// Why the sheet can take no day of a term (`AbsenceInput.reach`): the list says it under the term,
// the sheet as its notice.

export * as AbsenceClosed from "./AbsenceClosed.ts";

type Closed = Exclude<AbsenceInput.Reach, { readonly _tag: "Open" }>["_tag"];

export const title: Record<Closed, string> = {
  Forgotten: "Halbjahr vorbei",
  Unpublished: "Noch kein Stundenplan",
  NoLessons: "Noch kein Stundenplan",
};

export const text: Record<Closed, string> = {
  Forgotten:
    "Die Tage dieses Halbjahres kennt dein Stundenplan nicht mehr, darum kannst du hier keine Fehlzeit mehr eintragen.",
  Unpublished:
    "Sobald deine Schule den Stundenplan dieses Halbjahres veröffentlicht, kannst du hier Fehlzeiten eintragen.",
  NoLessons: "Sobald dein Gerät deine Stunden kennt, kannst du hier Fehlzeiten eintragen.",
};

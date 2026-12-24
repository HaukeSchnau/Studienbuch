/**
 * What a closure is called. WebUntis sends one name per holiday, and a school may fill it with a
 * code: IGS's holidays are "Ferien" and a digit, and its free days a date such as "3.10.".
 */
import type { SchoolImport } from "./SchoolImport.ts";

export * as ClosureName from "./ClosureName.ts";

/** Holidays by the last month and day they begin on, in the order of the year. */
type Seasons = ReadonlyArray<readonly [lastStart: string, name: string]>;

/** By ISO 3166-2 state, as `School.Row` holds it. */
const seasons = new Map<string, Seasons>([
  [
    "DE-NI",
    [
      ["01-15", "Weihnachtsferien"],
      ["02-29", "Halbjahresferien"],
      // Easter falls on 25 April at the latest, Ascension Day on 30 April at the earliest.
      ["04-25", "Osterferien"],
      ["06-15", "Pfingstferien"],
      ["09-15", "Sommerferien"],
      ["11-30", "Herbstferien"],
      ["12-31", "Weihnachtsferien"],
    ],
  ],
]);

const isCode = (name: string) => /^ferien$|\d$/iu.test(name) || !/\p{L}/u.test(name);

/**
 * The closure's own name if it reads like one. Otherwise its holidays, by the season it begins in
 * and the state's school year, or "Unterrichtsfrei" for a single day.
 */
export const readable = (
  { name, start, end }: Pick<typeof SchoolImport.ImportedClosure.Type, "name" | "start" | "end">,
  state: string | undefined,
): string => {
  const sent = name.trim();

  if (!isCode(sent)) return sent;

  if (start === end) return "Unterrichtsfrei";

  const day = start.slice(5);

  return seasons.get(state ?? "")?.find(([lastStart]) => day <= lastStart)?.[1] ?? "Ferien";
};

/**
 * The names under a day's stickers on the wave: all of them in one form and at one size, so no name
 * is cut and none stands out for its length.
 */
import { TextWidth } from "@stu/ui/TextWidth";

import type { DayLine } from "./DayLine.ts";

export * as DayNames from "./DayNames.ts";

/** The least size of whole names on a wide page. Below it, their short forms read better. */
const leastWhole = 14;

type Named = Exclude<DayLine.Stop, { readonly kind: "free" }>;

/** "Geschichte", but "WuN" for "Werte und Normen": several words would push the whole day into short names. */
const whole = ({ subject, short }: Named) => (/[\s-]/u.test(subject) ? short : subject);

/** The school's own short form, "MA", "EN", which has room under any sticker. */
const letters = ({ short: name, mark }: Named) => (mark.letters === "" ? name : mark.letters);

/**
 * The names of a day's `stops`: on a `wide` page whole where they are one word, else short, and as soon
 * as one doesn't fit into `room`, all of them in the next shorter form, down to the school's own.
 */
export const of = (
  stops: ReadonlyArray<DayLine.Stop>,
  {
    size,
    room,
    scale,
    wide,
  }: {
    readonly size: number;
    readonly room: number;
    readonly scale: number;
    readonly wide: boolean;
  },
): ReadonlyArray<TextWidth.Fitted> => {
  const written = (form: (stop: Named) => string) =>
    stops.map((stop) => (stop.kind === "free" ? "Frei" : form(stop)));

  const frame = { size: size * scale, room };

  /** All `names` at the size the longest one fits at, `undefined` when one doesn't fit. */
  const together = (names: ReadonlyArray<string>) => {
    const sizes = names.map((name) => TextWidth.fitting([name], "800", frame)?.size ?? 0);
    const size = Math.min(frame.size, ...sizes);

    return size === 0 ? undefined : names.map((text) => ({ text, size }));
  };

  const long = wide ? together(written(whole)) : undefined;

  if (long?.every((name) => name.size >= leastWhole * scale) === true) return long;

  const codes = written(letters);

  // As small as the fullest day needs, because half a code says nothing.
  const smallest = Math.min(
    frame.size,
    ...codes.map((code) => Math.floor((room / TextWidth.width(code, "800")) * 10) / 10),
  );

  return together(written((stop) => stop.short)) ?? codes.map((text) => ({ text, size: smallest }));
};

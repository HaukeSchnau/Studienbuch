/**
 * What a lesson's cell in a phone's week has room to say, each word at the size it fits at: its
 * sticker, its short name, and under it the room and what changed. No word is ever cut.
 */
import { TextWidth } from "@stu/ui/TextWidth";
import { Tokens } from "@stu/ui/Tokens";

import type { WeekItem } from "./WeekItem.ts";

export * as CellWords from "./CellWords.ts";

/** A line of a cell under its subject. */
export interface Line extends TextWidth.Fitted {
  readonly kind: "room" | "note" | "exam" | "off";
}

export interface CellWords {
  /** The sticker's size, `undefined` in a cell too low for one. */
  readonly sticker: number | undefined;
  readonly name: TextWidth.Fitted;
  /** What the name leaves free for a badge at its left and right, in a cell without a sticker. */
  readonly beside: { readonly left: number; readonly right: number };
  readonly lines: ReadonlyArray<Line>;
  /** An exam is written in it, and its word found no room, so a pencil at the corner says so. */
  readonly pencil: boolean;
  /** The lines' heights, closer together in a low cell. */
  readonly leading: Leading;
  /** Where the words start and end, from the cell's top. */
  readonly words: { readonly top: number; readonly bottom: number };
}

interface Leading {
  readonly name: number;
  readonly line: number;
  /** A note or an exam's pill, with its paper around the word. */
  readonly paper: number;
}

const airy: Leading = { name: 18, line: 16, paper: 20 };
const close: Leading = { name: 16, line: 14, paper: 18 };
const closest: Leading = { name: 14, line: 13, paper: 16 };

/** Between a word and the cell's edge, and around and in a note's or a pill's paper. */
export const padding = { cell: 3.5, paper: 3 };

/** A badge at the cell's corner, and in a low cell, where both need room beside a small sticker. */
export const badge = { usual: 21, low: 17 };

/** The dashed outline of a cancelled lesson. */
export const outline = 2;

/** The pill's white edge, which keeps it apart from a cell of its own colour. */
export const pillEdge = 1.5;

interface Said extends TextWidth.Words {
  readonly kind: Line["kind"];
}

/** "Sporthalle" as "Sporth." and "Musikraum" as "Musikr.", at the seam of the two words. */
const atSeam = (name: string) =>
  name.replace(/(?<=\p{L}{3})([rhsz])(?:aum|alle|aal|immer)$/u, "$1.");

/** Several rooms or teachers in a narrow column: "A101 +1" or "A101+" for "A101, A102". */
const several = (names: string, short: (name: string) => string): TextWidth.Words => {
  const [first = names, ...others] = names.split(", ");

  if (others.length === 0) return { texts: [names, short(names)] };

  const tail = ` +${String(others.length)}`;

  return { texts: [names, first + tail, short(first) + tail, `${first}+`], word: first, tail: "+" };
};

/** A double name stands by its first part: "Feldmann" for "Feldmann-Krause". */
const firstPart = (name: string) => name.replace(/^(\p{L}{3,})-.*$/u, "$1");

/** An exam's word without the school's own numbers: "Klausur" for "Klausur Sek2". */
const examWord = (kind: string) => kind.replace(/\s+\S*\d.*$/u, "");

/**
 * What a cell would say under its subject, by how much room there is, most first: all of it, the
 * change and the exam, the room and the change, and one line. The change comes before the exam and
 * the exam before the room, but an exam that would stand alone leaves its line to the room and shows
 * as a pencil.
 */
const said = (cell: WeekItem.Cell, exam: Said | undefined): ReadonlyArray<ReadonlyArray<Said>> => {
  if (cell.off !== undefined) return [[{ kind: "off", texts: [cell.shortChange ?? cell.off] }]];

  const room = cell.room?.now ?? "";
  const teacher = cell.teacher?.was === undefined ? "" : cell.teacher.now;
  const word = cell.shortChange ?? cell.note;

  const rooms: ReadonlyArray<Said> =
    room === "" ? [] : [{ kind: "room", ...several(room, atSeam) }];

  const inNote = rooms.map((said): Said => ({ ...said, kind: "note" }));
  const isNew = cell.room?.was !== undefined && room !== "";

  const changes: ReadonlyArray<Said> = [
    ...(isNew ? inNote : []),
    ...(teacher !== ""
      ? [{ kind: "note", ...several(teacher, firstPart) } as const]
      : isNew || word === undefined
        ? []
        : [{ kind: "note", texts: [word] } as const]),
  ];

  const unchanged = isNew ? [] : rooms;
  const exams = exam === undefined ? [] : [exam];

  // A change without a new value, such as "Verlegt", marks the room in the one line there is.
  const one =
    changes.length > 0 && teacher === "" && rooms.length > 0
      ? inNote
      : [...changes, ...rooms].slice(0, 1);

  return [
    [...unchanged, ...changes, ...exams],
    ...(changes.length > 0 && exam !== undefined ? [[...changes, exam]] : []),
    [...unchanged, ...changes],
    one,
  ];
};

const smallest = { sticker: 22, air: 2, leading: close };

const sizes = [
  { sticker: 40, air: 4, leading: airy },
  { sticker: 28, air: 2, leading: close },
  smallest,
];

const heightOf = (lines: ReadonlyArray<Said>, leading: Leading) =>
  lines.reduce(
    (sum, { kind }) => sum + (kind === "note" || kind === "exam" ? leading.paper : leading.line),
    leading.name,
  );

/**
 * The least height of a lesson with a time of its own at the text size `scale`: a sticker and a line
 * under its name.
 */
export const lowest = (cell: WeekItem.Cell, scale: number) =>
  smallest.sticker +
  smallest.air +
  heightOf(said(cell, undefined).at(-1) ?? [], smallest.leading) * scale;

/** What fits into a `cell` of this size at the text size `scale`: first the sticker, then the lines. */
export const of = (
  cell: WeekItem.Cell,
  {
    width,
    height,
    scale,
  }: { readonly width: number; readonly height: number; readonly scale: number },
): CellWords => {
  const { lesson, lessonRoom, lessonNote } = Tokens.type;
  const room = width - 2 * (padding.cell + (cell.off === undefined ? 0 : outline));
  const paper = { size: lessonNote.size * scale, room: width - 4 * padding.paper };
  const pill = { size: paper.size, room: paper.room - 2 * pillEdge };
  const word = cell.exam === undefined ? "" : examWord(cell.exam);

  // An exam's word is written whole or not at all: "Lernk." says less than the pencil.
  const exam: Said | undefined =
    word === "" || TextWidth.fitting([word], "800", pill) === undefined
      ? undefined
      : { kind: "exam", texts: [word] };

  const ways = said(cell, exam);

  const chosen = ways
    .flatMap((lines) => sizes.map((size) => ({ ...size, lines })))
    .find(
      ({ sticker, air, leading, lines }) =>
        sticker + air + heightOf(lines, leading) * scale <= height,
    );

  const leading = chosen?.leading ?? closest;
  const one = ways.at(-1) ?? [];
  const lines = chosen?.lines ?? (heightOf(one, closest) * scale <= height ? one : []);

  const fitted = ({ kind, ...words }: Said): Line => {
    switch (kind) {
      case "note":
        return { kind, ...TextWidth.fit(words, "800", paper) };
      case "exam":
        return { kind, ...TextWidth.fit(words, "800", pill) };
      case "off":
        return {
          kind,
          ...TextWidth.fit(words, "900", {
            size: (leading === closest ? 12 : lessonRoom.size) * scale,
            room,
          }),
        };
      case "room": {
        const size = leading === airy ? lessonRoom.size : lessonNote.size;

        return { kind, ...TextWidth.fit(words, "700", { size: size * scale, room }) };
      }
    }
  };

  const beside = {
    left: chosen === undefined && cell.exam !== undefined ? badge.low : 0,
    right: chosen === undefined && cell.homework === true ? badge.low : 0,
  };

  return {
    sticker: chosen?.sticker,
    beside,
    leading: {
      name: leading.name * scale,
      line: leading.line * scale,
      paper: leading.paper * scale,
    },
    name: TextWidth.fit(
      { texts: cell.mark.letters === "" ? [cell.short] : [cell.short, cell.mark.letters] },
      "900",
      {
        size: (leading === airy ? lesson.size : leading === close ? 13.5 : 12.5) * scale,
        room: room - beside.left - beside.right,
      },
    ),
    lines: lines.map(fitted),
    pencil: cell.exam !== undefined && !lines.some(({ kind }) => kind === "exam"),
    words: {
      top: (height + (chosen?.sticker ?? 0) - heightOf(lines, leading) * scale) / 2,
      bottom: (height + (chosen?.sticker ?? 0) + heightOf(lines, leading) * scale) / 2,
    },
  };
};

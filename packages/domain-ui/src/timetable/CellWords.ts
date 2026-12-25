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
  readonly kind: "room" | "teacher" | "note" | "exam" | "off";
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
  /** Open homework shows as a book at the other corner. */
  readonly book: boolean;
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

/** What a cell of a grown weekday says: the full name, and beside the sticker's right what fits. */
export interface Grown {
  readonly sticker: number;
  /** The size of a badge at its corner. */
  readonly badge: number;
  readonly name: TextWidth.Fitted;
  /** Under the name, from the top down, with what stands side by side in one row. */
  readonly rows: ReadonlyArray<ReadonlyArray<Line>>;
  readonly leading: Leading;
  /** Where the words start and end, from the cell's top. */
  readonly words: { readonly top: number; readonly bottom: number };
}

const airy: Leading = { name: 18, line: 16, paper: 20 };
const close: Leading = { name: 16, line: 14, paper: 18 };
const closest: Leading = { name: 14, line: 13, paper: 16 };

/** Between a word and the cell's edge, and around and in a note's or a pill's paper. */
export const padding = { cell: 3.5, paper: 3 };

/** A badge at the cell's corner, and in a low cell, where both need room beside a small sticker. */
export const badge = { usual: 21, low: 17, narrow: 15 };

/** From the cell's edges to a badge. */
export const badgeEdge = 3;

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

/** Its teacher is away and nobody takes the lesson over, which only the change's own word can say. */
export const isUntaught = ({ teacher }: Pick<WeekItem.Cell, "teacher">) =>
  teacher?.was !== undefined && teacher.now === "";

/** An exam's word without the school's own numbers: "Klausur" for "Klausur Sek2". */
const examWord = (kind: string) => kind.replace(/\s+\S*\d.*$/u, "");

/**
 * What a cell would say under its subject, by how much room there is, most first: all of it, the
 * change and the exam, the room and the change, and one line. The change comes before the exam and
 * the exam before the room, but an exam that would stand alone leaves its line to the room and shows
 * as a pencil. A column with the room for it says the teacher too, in `full`.
 */
const said = (
  cell: WeekItem.Cell,
  exam: Said | undefined,
  full = false,
): ReadonlyArray<ReadonlyArray<Said>> => {
  if (cell.off !== undefined) return [[{ kind: "off", texts: [cell.shortChange ?? cell.off] }]];

  const room = cell.room?.now ?? "";
  const teacher = cell.teacher?.was === undefined ? "" : cell.teacher.now;
  const word = cell.shortChange ?? cell.note;

  const rooms: ReadonlyArray<Said> =
    room === "" ? [] : [{ kind: "room", ...several(room, atSeam) }];

  const inNote = rooms.map((said): Said => ({ ...said, kind: "note" }));
  const isNew = cell.room?.was !== undefined && room !== "";
  const untaught = isUntaught(cell);

  const changes: ReadonlyArray<Said> = [
    ...(isNew ? inNote : []),
    ...(teacher !== ""
      ? [{ kind: "note", ...several(teacher, firstPart) } as const]
      : word === undefined || (isNew && !untaught)
        ? []
        : [{ kind: "note", texts: [word] } as const]),
  ];

  const unchanged = isNew ? [] : rooms;
  const exams = exam === undefined ? [] : [exam];

  // A change without a new value, such as "Verlegt", marks the room in the one line there is.
  const one =
    changes.length > 0 && teacher === "" && rooms.length > 0 && !untaught
      ? inNote
      : [...changes, ...rooms].slice(0, 1);

  const usual: ReadonlyArray<Said> =
    full && teacher === "" && cell.teacher !== undefined && cell.teacher.now !== ""
      ? [{ kind: "teacher", ...several(cell.teacher.now, firstPart) }]
      : [];

  return [
    ...(usual.length > 0 ? [[...unchanged, ...usual, ...changes, ...exams]] : []),
    [...unchanged, ...changes, ...exams],
    ...(changes.length > 0 && exam !== undefined ? [[...changes, exam]] : []),
    [...unchanged, ...changes],
    one,
  ];
};

/** From this width on, as on a tablet, "Mathematik" and the teacher fit under the sticker. */
const roomForNames = 90;

const smallest = { sticker: 22, air: 2, leading: close };

const sizes = [
  { sticker: 40, air: 4, leading: airy },
  { sticker: 28, air: 2, leading: close },
  smallest,
];

/** On a note or a pill, which stand taller than a plain word. */
export const isPaper = ({ kind }: Pick<Line, "kind">) => kind === "note" || kind === "exam";

const heightOf = (lines: ReadonlyArray<Said>, leading: Leading) =>
  lines.reduce((sum, said) => sum + (isPaper(said) ? leading.paper : leading.line), leading.name);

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

  const full = width >= roomForNames;
  const ways = said(cell, exam, full);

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
      case "room":
      case "teacher": {
        const size = leading === airy ? lessonRoom.size : lessonNote.size;

        return { kind, ...TextWidth.fit(words, "700", { size: size * scale, room }) };
      }
    }
  };

  const names = [
    full ? cell.subject : cell.short,
    cell.short,
    ...(cell.mark.letters === "" ? [] : [cell.mark.letters]),
  ] as const;

  const nameSize = (leading === airy ? lesson.size : leading === close ? 13.5 : 12.5) * scale;
  const between = { size: nameSize, room: room - 2 * badge.low };

  // Where the name has no room between two badges, the exam's stays. The label says the homework too.
  const book =
    cell.homework === true &&
    (chosen !== undefined ||
      cell.exam === undefined ||
      TextWidth.fitting(names, "900", between) !== undefined);

  const beside = {
    left: chosen === undefined && cell.exam !== undefined ? badge.low : 0,
    right: chosen === undefined && book ? badge.low : 0,
  };

  return {
    sticker: chosen?.sticker,
    beside,
    leading: {
      name: leading.name * scale,
      line: leading.line * scale,
      paper: leading.paper * scale,
    },
    name: TextWidth.fit({ texts: names }, "900", {
      size: nameSize,
      room: room - beside.left - beside.right,
    }),
    lines: lines.map(fitted),
    pencil: cell.exam !== undefined && !lines.some(({ kind }) => kind === "exam"),
    book,
    words: {
      top: (height + (chosen?.sticker ?? 0) - heightOf(lines, leading) * scale) / 2,
      bottom: (height + (chosen?.sticker ?? 0) + heightOf(lines, leading) * scale) / 2,
    },
  };
};

/** The sticker's room at the left of a grown cell, and what stands between two words in a row. */
export const inset = { edge: Tokens.space.sm + Tokens.space.xxs, gap: Tokens.space.sm };

const wides = [
  { from: 80, sticker: 54, name: 18, text: 14.5, leading: { name: 22, line: 19, paper: 21 } },
  { from: 48, sticker: 36, name: 16, text: 13, leading: { name: 19, line: 16, paper: 19 } },
  { from: 30, sticker: 24, name: 14, text: 12.5, leading: { name: 16, line: 14, paper: 17 } },
  { from: 0, sticker: 14, name: 12.5, text: 12, leading: { name: 14, line: 13, paper: 16 } },
] as const;

/** What a grown day's cell would say under the name, and what may go first where it is too low. */
const saidInFull = (cell: WeekItem.Cell): ReadonlyArray<Said & { readonly last: number }> => {
  // "Aufsicht" where "Betreuung" doesn't fit.
  const shorter = (word: string) => cell.shortChange ?? word;

  if (cell.off !== undefined)
    return [{ kind: "off", texts: [cell.off, shorter(cell.off)], last: 0 }];

  const { room, teacher, note, exam } = cell;

  // The new room or teacher says what changed.
  const told = [room, teacher].some((part) => part?.was !== undefined && part.now !== "");

  const place = (
    named: WeekItem.Cell["room"],
    kind: "room" | "teacher",
    short: (name: string) => string,
    last: number,
  ) =>
    named === undefined || named.now === ""
      ? []
      : named.was === undefined
        ? [{ kind, ...several(named.now, short), last }]
        : [{ kind: "note" as const, ...several(named.now, short), last: 0 }];

  return [
    ...place(room, "room", atSeam, 2),
    ...place(teacher, "teacher", firstPart, 3),
    ...(note === undefined || (told && !isUntaught(cell))
      ? []
      : [{ kind: "note" as const, texts: [note, shorter(note)] as const, last: 0 }]),
    ...(exam === undefined
      ? []
      : [{ kind: "exam" as const, texts: [exam, examWord(exam)] as const, last: 1 }]),
  ];
};

/** The words of a cell in the grown weekday, `width` points wide. */
export const inFull = (
  cell: WeekItem.Cell,
  {
    width,
    height,
    scale,
  }: { readonly width: number; readonly height: number; readonly scale: number },
): Grown => {
  const size = wides.find(({ from }) => height >= from * scale) ?? wides[3];
  const { leading } = size;
  // On the narrowest phones the name needs the room more.
  const sticker = Math.round(Math.min(size.sticker, 0.3 * width));
  const room = width - 3 * inset.edge - sticker;
  const least = Math.max(0, Math.floor((height / scale - leading.name) / leading.paper));

  const fitted = saidInFull(cell).flatMap(({ kind, last, ...words }) => {
    const paper =
      kind === "note" ? 2 * padding.paper : kind === "exam" ? 2 * (padding.paper + pillEdge) : 0;

    const weight = kind === "room" || kind === "teacher" ? "700" : kind === "off" ? "900" : "800";
    const frame = { size: size.text * scale, room: room - paper };

    // An exam's word whole or not at all, as in the usual cell.
    const line =
      kind === "exam"
        ? TextWidth.fitting(words.texts, weight, frame)
        : TextWidth.fit(words, weight, frame);

    return line === undefined
      ? []
      : [
          {
            line: { kind, ...line },
            last,
            width: TextWidth.width(line.text, weight) * line.size + paper,
          },
        ];
  });

  /** One under the other while there is room for that, else side by side. */
  const inRows = (words: typeof fitted) => {
    if (words.length <= least) return words.map(({ line }) => [line]);

    const rows: Array<{ lines: Array<Line>; width: number }> = [];

    for (const { line, width: wide } of words) {
      const open = rows.at(-1);

      if (open !== undefined && open.width + inset.gap + wide <= room) {
        open.lines.push(line);
        open.width += inset.gap + wide;
      } else {
        rows.push({ lines: [line], width: wide });
      }
    }

    return rows.map(({ lines }) => lines);
  };

  // The teacher leaves first, then the room and the exam; what changed stays the longest.
  let kept = fitted;

  while (kept.length > 0 && inRows(kept).length > least) {
    const next = Math.max(...kept.map(({ last }) => last));
    const index = kept.findLastIndex(({ last }) => last === next);

    kept = kept.filter((_, at) => at !== index);
  }

  const rows = inRows(kept);

  const under = rows.reduce(
    (sum, row) => sum + (row.some(isPaper) ? leading.paper : leading.line),
    0,
  );

  const top = (height - (leading.name + under) * scale) / 2;
  const corner = size === wides[0] ? badge.usual : badge.low;
  const taken = badgeEdge + corner;

  return {
    sticker,
    badge: corner,
    words: { top, bottom: height - top },
    name: TextWidth.fit({ texts: [cell.subject, cell.short] }, "900", {
      size: size.name * scale,
      // Beside the homework's badge where the name stands as high as that.
      room: cell.homework === true && top < taken ? room - taken + inset.edge : room,
    }),
    rows,
    leading: {
      name: leading.name * scale,
      line: leading.line * scale,
      paper: leading.paper * scale,
    },
  };
};

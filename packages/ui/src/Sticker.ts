/**
 * The style of the app's illustrations (D85): flat pieces in one small palette, stuck on with a
 * white die-cut edge and a faint shadow. A sticker is a list of pieces on a 24-unit grid; `svg`
 * turns it into an SVG document for Drawing, with room around the grid for the edge.
 */
export * as Sticker from "./Sticker.ts";

/** The brand's navy, green and blue, plus yellow, coral and teal, and the steps between. */
export const color = {
  navy: "#203755",
  green: "#3CB043",
  greenDark: "#25883A",
  greenLight: "#C9F2BC",
  blue: "#3B7FD9",
  blueLight: "#A9CBFA",
  yellow: "#FFC531",
  yellowDark: "#E09A0B",
  /** A rim for yellow on white, at 4.1:1. */
  amber: "#B06F00",
  coral: "#FF6B57",
  red: "#E8443A",
  teal: "#2BB5A6",
  tealLight: "#A6EDE3",
  terracotta: "#E57A3D",
  wood: "#F2D49B",
  cream: "#FFF4DA",
  glass: "#E6F4FF",
  /** White in shade: a folded corner, a sole. */
  mist: "#D5E2F4",
  white: "#FFFFFF",
} as const;

export type Piece =
  | { readonly fill: string; readonly d: string }
  | { readonly stroke: string; readonly width: number; readonly d: string };

export const fill = (paint: string, d: string): Piece => ({ fill: paint, d });

/** A line with round ends, `width` units wide. */
export const stroke = (paint: string, width: number, d: string): Piece => ({
  stroke: paint,
  width,
  d,
});

const n = (value: number) => String(Math.round(value * 100) / 100);

/** A circle as path data, for `fill` and `stroke`. */
export const circle = (x: number, y: number, r: number) =>
  `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0`;

// The edge is every piece again in white, 1.4 units wider all round. Behind it, a navy halo 0.6
// units wider still draws the cut on white and pale surfaces, where the edge alone disappears, and a
// navy shadow sits 0.9 units lower. Each is one group, so overlapping pieces don't darken it.
const edge = 2.8;

/** The outline of all pieces that a layer draws with one width: the filled ones, or strokes. */
interface Outline {
  readonly d: string;
  readonly filled: boolean;
  /** The strokes' own width, 0 for the filled pieces. */
  readonly width: number;
}

// A layer has one paint, so it draws its pieces joined. The phones make a view of every element, and
// a week shows about seventy stickers: with an element per piece and layer, a sticker had 39 of them.
const outlines = (pieces: ReadonlyArray<Piece>): ReadonlyArray<Outline> => {
  const joined = new Map<number, string>();

  for (const piece of pieces) {
    const width = "fill" in piece ? 0 : piece.width;

    joined.set(width, `${joined.get(width) ?? ""}${piece.d}`);
  }

  return Array.from(joined, ([width, d]) => ({ d, filled: width === 0, width }));
};

const layer = (all: ReadonlyArray<Outline>, paint: string, widen: number, attributes = "") =>
  `<g fill='${paint}' stroke='${paint}'${attributes}>` +
  all
    .map(
      ({ filled, width }, index) =>
        `<use href='#o${String(index)}'${filled ? "" : " fill='none'"} stroke-width='${n(width + widen)}'/>`,
    )
    .join("") +
  `</g>`;

const drawn = (piece: Piece) =>
  "fill" in piece
    ? `<path d='${piece.d}' fill='${piece.fill}'/>`
    : `<path d='${piece.d}' fill='none' stroke='${piece.stroke}' stroke-width='${n(piece.width)}'/>`;

/** A sticker's document without its colours, for a lesson that is cancelled. */
export const grey = (document: string) =>
  document.replaceAll(/#[\dA-F]{6}/giu, (hex) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

    const shade = Math.round(0.21 * r + 0.72 * g + 0.07 * b)
      .toString(16)
      .padStart(2, "0");

    return `#${shade}${shade}${shade}`;
  });

export interface Extras {
  /** Cut through all of it, so what lies behind shows. */
  readonly holes?: string;
  /** The way it came, dashed in white, for one on the sky. It has no edge, as it is no piece. */
  readonly trail?: string;
}

/** The sticker as a whole SVG document, its 24-unit grid inset by the edge's 1.5 units. */
export const svg = (pieces: ReadonlyArray<Piece>) => svgWith(pieces, {});

/** `svg` for a large drawing that has more than its pieces. */
export const svgWith = (pieces: ReadonlyArray<Piece>, { holes, trail }: Extras) => {
  const all = outlines(pieces);

  const sticker =
    layer(all, color.navy, edge + 1.2, ` opacity='.1'`) +
    layer(all, color.navy, edge, ` opacity='.18' transform='translate(0 .9)'`) +
    layer(all, color.white, edge) +
    pieces.map(drawn).join("");

  return (
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='-1.5 -1.5 27 27' stroke-linecap='round' stroke-linejoin='round'>` +
    `<defs>${all.map(({ d }, index) => `<path id='o${String(index)}' d='${d}'/>`).join("")}${holes === undefined ? "" : mask(holes)}</defs>` +
    (trail === undefined
      ? ""
      : `<path d='${trail}' fill='none' stroke='${color.white}' stroke-width='.9' stroke-dasharray='1.5 2'/>`) +
    (holes === undefined ? sticker : `<g mask='url(#cut)'>${sticker}</g>`) +
    `</svg>`
  );
};

const mask = (holes: string) =>
  `<mask id='cut' maskUnits='userSpaceOnUse' x='-1.5' y='-1.5' width='27' height='27'><path d='M-1.5-1.5h27v27h-27Z' fill='#FFFFFF'/><path d='${holes}' fill='#000000'/></mask>`;

/**
 * Unterschriften: a line someone draws on the student's device, and the day they drew it, as in the
 * paper Studienbuch. A drawing proves nothing about who drew it, so nothing here says so. The row
 * that is signed keeps its signatures as optional fields and is sealed with them (ADR 0052).
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";

export * as Signature from "./Signature.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The box every signature is stored on. {@link fit} brings a drawing there from the field it was drawn on. */
export const box = { width: 1000, height: 350 } as const;

/** What someone draws on, in units of its own. */
export interface Field {
  readonly width: number;
  readonly height: number;
  /** How far down the line to sign on stands. */
  readonly line: number;
}

/** {@link box} with the line of the pads before round nine, so old and new signatures stand level. */
export const boxField: Field = { ...box, line: 273 };

/** The most characters of {@link Strokes}. A row with many signatures gives each less room. */
export const maxLength = 6144;

/**
 * The pad takes no stroke after this many, so that a drawing always fits `room` characters: a stroke's two
 * ends take 20 at most, and {@link fromPoints} leaves out what lies between them if it must.
 */
export const strokesIn = (room: number) => Math.max(1, Math.min(36, Math.floor(room / 20)));

/**
 * SVG path data on {@link box}: per stroke an absolute move, then relative lines in whole units,
 * such as `M120 210l3 -2 4 1`. It holds at least one stroke, so an empty signature doesn't decode.
 */
export const Strokes = Schema.String.check(
  Schema.isPattern(/^(?:M\d{1,4} \d{1,3}l-?\d{1,4} -?\d{1,3}(?: -?\d{1,4} -?\d{1,3})*)+$/u),
  Schema.isMaxLength(maxLength),
).pipe(Schema.brand("SignatureStrokes"));

export type Strokes = typeof Strokes.Type;

/** A random UUID (version 4) from the caller, which a later signature can name. */
export const Id = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("SignatureId"));

export type Id = typeof Id.Type;

/**
 * Only the line and the day: no time of day, speed, pressure or name, as the privacy notice says.
 * A new field here changes that notice.
 */
export const Drawn = Schema.Struct({
  id: Id,
  strokes: Strokes,
  signedOn: CivilTime.PlainDate,
  /** The signature this one was drawn under, such as the parent's that a teacher signs after. */
  follows: Schema.optionalKey(Id),
});

export type Drawn = typeof Drawn.Type;

/** How a drawing gets from one field to another: each point times `scale`, then moved. */
export interface Place {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/** What a drawing keeps free at each edge of a field, as a share of its width: half a thick line. */
const edge = 0.005;

/** The least and the most, one by one: a scribble has more points than a call takes arguments. */
const ends = (values: ReadonlyArray<number>) =>
  values.reduce(
    ([least, most], value): readonly [number, number] => [
      Math.min(least, value),
      Math.max(most, value),
    ],
    [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as readonly [number, number],
  );

/**
 * Where a drawing made on `from` lies on `to`, in its own proportions. It is as large against the field's
 * width as it was, or smaller where the field is too low for it, and stands on the line, moved only as far
 * as it takes to lie inside.
 */
export const fit = (
  strokes: ReadonlyArray<ReadonlyArray<Point>>,
  from: Field,
  to: Field,
): Place => {
  const wide = to.width / from.width;

  return Arr.match(strokes.flat(), {
    onEmpty: () => ({ scale: wide, x: 0, y: to.line - from.line * wide }),
    onNonEmpty: (points) => {
      const [left, right] = ends(points.map(({ x }) => x));
      const [top, bottom] = ends(points.map(({ y }) => y));
      const free = edge * to.width;

      const scale = Math.min(
        wide,
        (to.width - 2 * free) / (right - left),
        (to.height - 2 * free) / (bottom - top),
      );

      const inside = (at: number, size: number, most: number) =>
        Math.max(free, Math.min(at, most - free - size));

      const width = (right - left) * scale;
      const x = inside(((left + right) * wide - width) / 2, width, to.width);
      const y = inside(to.line - (from.line - top) * scale, (bottom - top) * scale, to.height);

      return { scale, x: x - left * scale, y: y - top * scale };
    },
  });
};

/** A point of the first field on the second. */
export const placed =
  ({ scale, x, y }: Place) =>
  (point: Point): Point => ({ x: point.x * scale + x, y: point.y * scale + y });

const clamp = (value: number, most: number) => Math.min(Math.max(Math.round(value), 0), most);

/** In whole units, inside the box. */
const onBox = ({ x, y }: Point): Point => ({ x: clamp(x, box.width), y: clamp(y, box.height) });

/** How far `point` lies from the line between `start` and `end`. */
const distance = (point: Point, start: Point, end: Point) => {
  const run = end.x - start.x;
  const rise = end.y - start.y;
  const x = point.x - start.x;
  const y = point.y - start.y;
  const squared = run * run + rise * rise;
  const along = squared === 0 ? 0 : Math.min(Math.max((x * run + y * rise) / squared, 0), 1);

  return Math.hypot(x - along * run, y - along * rise);
};

/**
 * Ramer-Douglas-Peucker: drops the points that lie within `tolerance` of the line without them. It
 * keeps its open spans in a list, because a scribble could nest calls deeper than Hermes allows.
 */
const simplify = (
  points: Arr.NonEmptyReadonlyArray<Point>,
  tolerance: number,
): ReadonlyArray<Point> => {
  const last = points.length - 1;
  const kept = new Set([0, last]);
  const open: Array<readonly [number, number]> = [[0, last]];

  for (let span = open.pop(); span !== undefined; span = open.pop()) {
    const [from, to] = span;
    const start = Arr.getUnsafe(points, from);
    const end = Arr.getUnsafe(points, to);
    let most = tolerance;
    let farthest = from;

    for (let index = from + 1; index < to; index++) {
      const off = distance(Arr.getUnsafe(points, index), start, end);

      if (off > most) {
        most = off;
        farthest = index;
      }
    }

    if (farthest !== from) {
      kept.add(farthest);
      open.push([from, farthest], [farthest, to]);
    }
  }

  return points.filter((_, index) => kept.has(index));
};

/** One stroke's path data. A tap has one point and becomes a line of no length, drawn as a dot. */
export const path = (points: ReadonlyArray<Point>): string =>
  Arr.match(points, {
    onEmpty: () => "",
    onNonEmpty: (stroke) => {
      const first = Arr.headNonEmpty(stroke);
      const ends = stroke.length === 1 ? stroke : Arr.tailNonEmpty(stroke);
      const lines = Arr.zipWith(stroke, ends, (a, b) => `${b.x - a.x} ${b.y - a.y}`);

      return `M${first.x} ${first.y}l${lines.join(" ")}`;
    },
  });

/** Each stroke's points on {@link box}, for a drawing that isn't SVG, such as a PDF. */
export const points = (strokes: Strokes): ReadonlyArray<ReadonlyArray<Point>> =>
  strokes
    .split("M")
    .slice(1)
    .map((stroke) => {
      const [x = 0, y = 0, ...lines] = stroke.split(/[ l]/u).map(Number);

      return Arr.scan(Arr.chunksOf(lines, 2), { x, y }, (from, [right, down = 0]) => ({
        x: from.x + right,
        y: from.y + down,
      }));
    });

// The last one lies past the box's diagonal, where every stroke is down to its two ends.
const tolerances = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];

const decode = Schema.decodeUnknownOption(Strokes);

/**
 * Strokes drawn on {@link box} as they are stored, simplified as little as `room`, the most
 * characters, allows. `None` without a stroke, or if not even each one's two ends fit.
 */
export const fromPoints = (
  strokes: ReadonlyArray<ReadonlyArray<Point>>,
  room: number,
): Option.Option<Strokes> => {
  const drawn = strokes.flatMap((stroke) =>
    Arr.isReadonlyArrayNonEmpty(stroke) ? [Arr.map(stroke, onBox)] : [],
  );

  return Arr.findFirst(tolerances, (tolerance) =>
    Option.filter(
      decode(drawn.map((stroke) => path(simplify(stroke, tolerance))).join("")),
      (fitting) => fitting.length <= room,
    ),
  );
};

/**
 * Unterschriften: a line someone draws on the student's device, and the day they drew it, as in the
 * paper Studienbuch. A drawing proves nothing about who drew it, so nothing here says so. The row
 * that is signed keeps its signatures as optional fields and is sealed with them (ADR 0050).
 */
import * as Arr from "effect/Array";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CivilTime } from "../civil-time/CivilTime.ts";

export * as Signature from "./Signature.ts";

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Who signs beside the student: a parent or guardian, or a teacher. */
export const Signer = Schema.Literals(["parent", "teacher"]);

export type Signer = typeof Signer.Type;

/** The box every signature is drawn on, as wide for its height as the pad on a phone. */
export const box = { width: 1000, height: 350 } as const satisfies Size;

/** The pad takes no stroke after this many, so the two ends of each always fit {@link Strokes}. */
export const maxStrokes = 300;

const maxLength = 6144;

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

const clamp = (value: number, most: number) => Math.min(Math.max(Math.round(value), 0), most);

/** Fits what was drawn on `pad` into the box, centred and undistorted, in whole units. */
const onBox = (pad: Size) => {
  const scale = Math.min(box.width / pad.width, box.height / pad.height);
  const left = (box.width - pad.width * scale) / 2;
  const top = (box.height - pad.height * scale) / 2;

  return ({ x, y }: Point): Point => ({
    x: clamp(left + x * scale, box.width),
    y: clamp(top + y * scale, box.height),
  });
};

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
 * The strokes drawn on a pad of that size as {@link Strokes}, simplified as little as the length
 * allows. `None` without a stroke, or with more than {@link maxStrokes} that don't fit.
 */
export const fromPoints = (
  strokes: ReadonlyArray<ReadonlyArray<Point>>,
  pad: Size,
): Option.Option<Strokes> => {
  const drawn = strokes.flatMap((stroke) =>
    Arr.isReadonlyArrayNonEmpty(stroke) ? [Arr.map(stroke, onBox(pad))] : [],
  );

  return Arr.findFirst(tolerances, (tolerance) =>
    decode(drawn.map((stroke) => path(simplify(stroke, tolerance))).join("")),
  );
};

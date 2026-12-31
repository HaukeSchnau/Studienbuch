import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

export * as Jpeg from "./Jpeg.ts";

/** The bytes aren't a whole JPEG. */
export class Malformed extends Schema.TaggedError<Malformed, { readonly brand: unique symbol }>()(
  "Jpeg.Malformed",
  {},
) {}

const marker = { start: 0xd8, end: 0xd9, scan: 0xda, app0: 0xe0, app2: 0xe2 };

/** What draws the picture: its frame, tables and scans. */
const draws = (code: number) =>
  (code >= 0xc0 && code <= 0xcf && code !== 0xc8) || (code >= marker.scan && code <= 0xdf);

/** Markers without content, which have no place between a photo's segments. */
const isAlone = (code: number) => code < 0xc0 || (code >= 0xd0 && code <= marker.start);

/** `RST0` to `RST7` and an escaped `FF` stand inside a scan's data. */
const inScan = (code: number) => code === 0x00 || (code >= 0xd0 && code <= 0xd7);

const bytesOf = (text: string) => Array.from(new TextEncoder().encode(text));

const jfif = bytesOf("JFIF\0");
const icc = bytesOf("ICC_PROFILE\0");

const startsWith = (content: Uint8Array, name: ReadonlyArray<number>) =>
  name.every((byte, index) => content[index] === byte);

/** Bytes of a JFIF header up to its density. The size of a small second picture follows, and that. */
const density = 12;

/** What stays of a segment: what draws the picture, its colour profile and its pixels' density. */
const kept = (code: number, segment: Uint8Array): ReadonlyArray<Uint8Array> => {
  const content = segment.subarray(4);

  if (code === marker.app0 && startsWith(content, jfif) && content.length >= density) {
    // The two zeros say that no second picture follows.
    return [
      Uint8Array.of(0xff, code, 0, density + 4),
      content.subarray(0, density),
      new Uint8Array(2),
    ];
  }

  return draws(code) || (code === marker.app2 && startsWith(content, icc)) ? [segment] : [];
};

/**
 * The same picture without anything it says about where, when and with what it was taken. It keeps
 * what draws the picture and drops all else, known or not: Exif with its position, XMP, comments, a
 * maker's own segments, and what a camera appends after the picture, such as a film.
 *
 * The privacy notice promises this, so it runs last before a photo is sealed, whatever encoded it.
 */
export const strip = (jpeg: Uint8Array): Result.Result<Uint8Array<ArrayBuffer>, Malformed> => {
  const malformed = Result.fail(Malformed.make());
  const parts: Array<Uint8Array> = [Uint8Array.of(0xff, marker.start)];
  let at = 2;
  let scans = 0;

  if (jpeg[0] !== 0xff || jpeg[1] !== marker.start) return malformed;

  for (;;) {
    if (jpeg[at] !== 0xff) return malformed;

    // Any number of `FF` may fill the room before a marker.
    while (jpeg[at + 1] === 0xff) at += 1;
    const code = jpeg[at + 1];

    if (code === undefined || isAlone(code)) return malformed;

    if (code === marker.end) {
      if (scans === 0) return malformed;
      parts.push(Uint8Array.of(0xff, marker.end));

      return Result.succeed(joined(parts));
    }

    const length = (jpeg[at + 2] ?? 0) * 256 + (jpeg[at + 3] ?? 0);
    let end = at + 2 + length;

    if (length < 2 || end > jpeg.length) return malformed;

    if (code === marker.scan) {
      scans += 1;

      while (end < jpeg.length && !(jpeg[end] === 0xff && !inScan(jpeg[end + 1] ?? 0))) end += 1;
    }

    parts.push(...kept(code, jpeg.subarray(at, end)));
    at = end;
  }
};

/** A picture as its frame describes it. */
export interface Frame {
  readonly width: number;
  readonly height: number;
  /** 3 for colour, 1 for grey. */
  readonly components: number;
}

/** Whether a segment is a frame, whichever way it was coded, rather than a table between them. */
const isFrame = (code: number) =>
  code >= 0xc0 && code <= 0xcf && code !== 0xc4 && code !== 0xc8 && code !== 0xcc;

/** The frame of a JPEG, `None` for bytes that hold none before their first scan. */
export const frameOf = (jpeg: Uint8Array): Option.Option<Frame> => {
  const number = (at: number) => (jpeg[at] ?? 0) * 256 + (jpeg[at + 1] ?? 0);
  let at = 2;

  while (jpeg[at] === 0xff && at < jpeg.length) {
    const code = jpeg[at + 1] ?? 0;

    if (isFrame(code)) {
      const frame = {
        width: number(at + 7),
        height: number(at + 5),
        components: jpeg[at + 9] ?? 0,
      };

      return Option.some(frame).pipe(
        Option.filter(
          ({ width, height, components }) =>
            width > 0 && height > 0 && (components === 1 || components === 3),
        ),
      );
    }

    if (code === marker.scan || isAlone(code)) break;
    at += code === 0xff ? 1 : 2 + number(at + 2);
  }

  return Option.none();
};

const joined = (parts: ReadonlyArray<Uint8Array>) => {
  const all = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;

  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }

  return all;
};

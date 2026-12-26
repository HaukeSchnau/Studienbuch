// An invented photo as a phone takes one, for tests: it lies on its side, says so in its Exif, and
// says where, when and with what it was taken. No real photo is in the repository.

export * as JpegTesting from "./JpegTesting.ts";

type Rgb = readonly [red: number, green: number, blue: number];

/** The upright photo's corners. */
export const corners = {
  topLeft: [220, 40, 40],
  topRight: [40, 160, 60],
  bottomLeft: [40, 70, 210],
  bottomRight: [235, 205, 60],
} as const satisfies Record<string, Rgb>;

/** Words that only the photo's metadata holds, each in another place. */
export const secrets = {
  exif: "Erfundene Kamera",
  xmp: "Erfundener Ort",
  comment: "Erfundener Kommentar",
  maker: "Erfundener Hersteller",
  trailer: "Erfundener Film",
};

/** 52° 22' 28" N, 9° 44' 20" E as Exif stores it: degrees, minutes and seconds as fractions of 1. */
export const position = [52, 22, 28, 9, 44, 20];

const ascii = (text: string) => Array.from(new TextEncoder().encode(text));
const big16 = (value: number) => [(value >> 8) & 0xff, value & 0xff];
const little16 = (value: number) => [value & 0xff, (value >> 8) & 0xff];
const little32 = (value: number) => [...little16(value & 0xffff), ...little16(value >>> 16)];

const segment = (code: number, content: ReadonlyArray<number>) => [
  0xff,
  code,
  ...big16(content.length + 2),
  ...content,
];

/** The bytes of one Exif fraction, `value / 1`. */
export const fraction = (value: number) => [...little32(value), ...little32(1)];

/** Exif that turns the picture upright by a quarter clockwise, names the camera and its position. */
const exif = () => {
  const camera = [...ascii(secrets.exif), 0];

  const entry = (tag: number, type: number, count: number, value: ReadonlyArray<number>) => [
    ...little16(tag),
    ...little16(type),
    ...little32(count),
    ...value,
  ];

  // The TIFF header, then a directory of 3 entries, the camera's name, and the GPS directory of 4.
  const cameraAt = 8 + 2 + 3 * 12 + 4;
  const gpsAt = cameraAt + camera.length;
  const latitudeAt = gpsAt + 2 + 4 * 12 + 4;

  return segment(0xe1, [
    ...ascii("Exif\0\0"),
    ...ascii("II*\0"),
    ...little32(8),
    ...little16(3),
    ...entry(0x010f, 2, camera.length, little32(cameraAt)),
    ...entry(0x0112, 3, 1, [6, 0, 0, 0]),
    ...entry(0x8825, 4, 1, little32(gpsAt)),
    ...little32(0),
    ...camera,
    ...little16(4),
    ...entry(1, 2, 2, [...ascii("N"), 0, 0, 0]),
    ...entry(2, 5, 3, little32(latitudeAt)),
    ...entry(3, 2, 2, [...ascii("E"), 0, 0, 0]),
    ...entry(4, 5, 3, little32(latitudeAt + 24)),
    ...little32(0),
    ...position.flatMap(fraction),
  ]);
};

const metadata = () => [
  ...exif(),
  ...segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>${secrets.xmp}</x:xmpmeta>`)),
  ...segment(0xe2, [...ascii("MPF\0"), ...ascii(secrets.maker)]),
  ...segment(0xfe, ascii(secrets.comment)),
];

/** The start of each code length's codes in a Huffman table, and the values in their order. */
const huffman = (counts: ReadonlyArray<number>, values: ReadonlyArray<number>) => {
  const codes = new Map<number, readonly [code: number, length: number]>();
  let code = 0;
  let next = 0;

  for (const [index, count] of counts.entries()) {
    for (const value of values.slice(next, next + count)) {
      codes.set(value, [code, index + 1]);
      code += 1;
    }

    next += count;
    code *= 2;
  }

  return { table: [...counts, ...values], codes };
};

// The standard's own table for the brightness of a block, and one whose only code ends a block.
const levels = huffman(
  [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
);

const rest = huffman([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0]);

const bright = ([red, green, blue]: Rgb) =>
  [
    0.299 * red + 0.587 * green + 0.114 * blue - 128,
    -0.1687 * red - 0.3313 * green + 0.5 * blue,
    0.5 * red - 0.4187 * green - 0.0813 * blue,
  ].map(Math.round);

/** A baseline JPEG of `columns` by `rows` squares of 8 pixels, each in the one colour `at` gives. */
const drawn = (
  columns: number,
  rows: number,
  at: (column: number, row: number) => Rgb,
  head: ReadonlyArray<number>,
) => {
  const bits: Array<number> = [];
  let pending = 0;
  let held = 0;

  const put = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit -= 1) {
      pending = pending * 2 + ((value >> bit) & 1);
      held += 1;

      if (held < 8) continue;
      bits.push(pending, ...(pending === 0xff ? [0] : []));
      pending = 0;
      held = 0;
    }
  };

  const before = [0, 0, 0];

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      for (const [component, level] of bright(at(column, row)).entries()) {
        const step = level - (before[component] ?? 0);
        before[component] = level;
        const size = step === 0 ? 0 : Math.floor(Math.log2(Math.abs(step))) + 1;
        put(...(levels.codes.get(size) ?? [0, 0]));
        put(step < 0 ? step + 2 ** size - 1 : step, size);
        put(0, 1);
      }
    }
  }

  if (held > 0) put(0x7f, 8 - held);

  return Uint8Array.from([
    0xff,
    0xd8,
    ...segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...head,
    ...segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, ...ascii("Farbprofil")]),
    ...segment(0xdb, [0, ...Array.from({ length: 64 }, () => 8)]),
    ...segment(0xc0, [
      8,
      ...big16(rows * 8),
      ...big16(columns * 8),
      3,
      ...[1, 2, 3].flatMap((component) => [component, 0x11, 0]),
    ]),
    ...segment(0xc4, [0x00, ...levels.table]),
    ...segment(0xc4, [0x10, ...rest.table]),
    ...segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
    ...bits,
    0xff,
    0xd9,
  ]);
};

/**
 * A photo that stands `width` by `height` squares of 8 pixels once turned upright, its corners in
 * `corners`' colours, stored on its side as a phone held upright stores it.
 */
export const photo = (width: number, height: number): Uint8Array<ArrayBuffer> => {
  // Exif's orientation 6: the stored picture's left edge is the upright one's top.
  const upright = (column: number, row: number): Rgb => {
    const top = column < height / 2;
    const left = row >= width / 2;

    return top
      ? left
        ? corners.topLeft
        : corners.topRight
      : left
        ? corners.bottomLeft
        : corners.bottomRight;
  };

  return Uint8Array.from([...drawn(height, width, upright, metadata()), ...ascii(secrets.trailer)]);
};

/** The same picture as `photo` draws, with nothing in it that `Jpeg.strip` has to drop. */
export const bare = (width: number, height: number): Uint8Array<ArrayBuffer> => {
  const whole = photo(width, height);
  const said = metadata().length;
  const jfif = 2 + 18;

  return Uint8Array.from([
    ...whole.subarray(0, jfif),
    ...whole.subarray(jfif + said, whole.length - secrets.trailer.length),
  ]);
};

// A TrueType font as the PDF writer needs it: the glyph of a character, its advance, and a copy of
// the font that keeps only the glyphs a document draws. The copy keeps every glyph's number, so
// the PDF maps its own codes to glyphs (CIDToGIDMap) and needs no cmap in the font.

export * as TrueType from "./TrueType.ts";

export interface Font {
  readonly unitsPerEm: number;
  readonly ascender: number;
  readonly descender: number;
  readonly box: readonly [number, number, number, number];
  /** The glyph of each code point the font maps. */
  readonly glyphs: ReadonlyMap<number, number>;
  /** Each glyph's advance, in font units. */
  readonly advances: ReadonlyArray<number>;
  readonly tables: ReadonlyMap<string, Uint8Array>;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const tag = (data: DataView, at: number) =>
  String.fromCharCode(
    data.getUint8(at),
    data.getUint8(at + 1),
    data.getUint8(at + 2),
    data.getUint8(at + 3),
  );

/** The font's tables by tag. A table the font lacks reads as empty, and reading it fails. */
const tablesOf = (bytes: Uint8Array): ReadonlyMap<string, Uint8Array> => {
  const data = view(bytes);

  return new Map(
    Array.from({ length: data.getUint16(4) }, (_, index) => {
      const record = 12 + index * 16;
      const offset = data.getUint32(record + 8);

      return [tag(data, record), bytes.subarray(offset, offset + data.getUint32(record + 12))];
    }),
  );
};

const table = (tables: ReadonlyMap<string, Uint8Array>, name: string) =>
  tables.get(name) ?? new Uint8Array();

/** Format 4 maps the Basic Multilingual Plane in segments; format 12 maps every plane in groups. */
const cmapOf = (bytes: Uint8Array): ReadonlyMap<number, number> => {
  const data = view(bytes);

  const records = Array.from({ length: data.getUint16(2) }, (_, index) => {
    const offset = data.getUint32(4 + index * 8 + 4);

    return { offset, format: data.getUint16(offset) };
  });

  const glyphs = new Map<number, number>();
  const full = records.find((record) => record.format === 12);
  const basic = records.find((record) => record.format === 4);

  if (full !== undefined) {
    const groups = data.getUint32(full.offset + 12);

    for (let group = 0; group < groups; group++) {
      const at = full.offset + 16 + group * 12;
      const first = data.getUint32(at);
      const glyph = data.getUint32(at + 8);

      for (let code = first; code <= data.getUint32(at + 4); code++) {
        glyphs.set(code, glyph + code - first);
      }
    }
  } else if (basic !== undefined) {
    const segments = data.getUint16(basic.offset + 6) / 2;
    const ends = basic.offset + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;

    for (let segment = 0; segment < segments; segment++) {
      const first = data.getUint16(starts + segment * 2);
      const delta = data.getUint16(deltas + segment * 2);
      const rangeAt = ranges + segment * 2;
      const range = data.getUint16(rangeAt);

      for (let code = first; code <= data.getUint16(ends + segment * 2); code++) {
        if (code === 0xffff) break;

        const raw = range === 0 ? code : data.getUint16(rangeAt + range + (code - first) * 2);
        const glyph = range !== 0 && raw === 0 ? 0 : (raw + delta) & 0xffff;

        if (glyph !== 0) glyphs.set(code, glyph);
      }
    }
  }

  return glyphs;
};

export const parse = (bytes: Uint8Array): Font => {
  const tables = tablesOf(bytes);
  const head = view(table(tables, "head"));
  const hhea = view(table(tables, "hhea"));
  const hmtx = view(table(tables, "hmtx"));
  const count = view(table(tables, "maxp")).getUint16(4);
  const metrics = hhea.getUint16(34);

  return {
    unitsPerEm: head.getUint16(18),
    ascender: hhea.getInt16(4),
    descender: hhea.getInt16(6),
    box: [head.getInt16(36), head.getInt16(38), head.getInt16(40), head.getInt16(42)],
    // A subset carries no cmap: the PDF maps its codes to glyphs.
    glyphs: tables.has("cmap") ? cmapOf(table(tables, "cmap")) : new Map(),
    // Glyphs past the last metric share its advance.
    advances: Array.from({ length: count }, (_, glyph) =>
      hmtx.getUint16(Math.min(glyph, metrics - 1) * 4),
    ),
    tables,
  };
};

/** Where each glyph starts in `glyf`, and where the last one ends. */
const offsetsOf = (font: Font): ReadonlyArray<number> => {
  const loca = view(table(font.tables, "loca"));
  const long = view(table(font.tables, "head")).getInt16(50) === 1;

  return Array.from({ length: font.advances.length + 1 }, (_, glyph) =>
    long ? loca.getUint32(glyph * 4) : loca.getUint16(glyph * 2) * 2,
  );
};

const MORE_COMPONENTS = 0x20;

/** The glyphs a composite glyph, such as "ğ" from "g" and a breve, draws with. */
const componentsOf = (glyph: Uint8Array): ReadonlyArray<number> => {
  if (glyph.byteLength === 0) return [];

  const data = view(glyph);

  if (data.getInt16(0) >= 0) return [];

  const found: Array<number> = [];
  let at = 10;
  let flags = MORE_COMPONENTS;

  while ((flags & MORE_COMPONENTS) !== 0) {
    flags = data.getUint16(at);
    found.push(data.getUint16(at + 2));
    // Arguments of two words or two bytes, then a scale of one, two or four F2Dot14 numbers.
    at += 4 + ((flags & 0x01) !== 0 ? 4 : 2);
    at += (flags & 0x08) !== 0 ? 2 : (flags & 0x40) !== 0 ? 4 : (flags & 0x80) !== 0 ? 8 : 0;
  }

  return found;
};

const padded = (length: number) => (length + 3) & ~3;

const checksum = (bytes: Uint8Array) => {
  const data = view(bytes);
  let sum = 0;

  for (let at = 0; at < bytes.byteLength; at += 4) {
    sum = (sum + data.getUint32(at)) >>> 0;
  }

  return sum;
};

/** A font file of `tables`, each four-byte aligned, with their checksums and the file's. */
export const write = (tables: ReadonlyMap<string, Uint8Array>): Uint8Array => {
  const tags = [...tables.keys()].sort();
  const header = 12 + tags.length * 16;
  const size = tags.reduce((total, name) => total + padded(table(tables, name).byteLength), header);
  const bytes = new Uint8Array(size);
  const data = view(bytes);
  const power = 2 ** Math.floor(Math.log2(tags.length));

  data.setUint32(0, 0x00010000);
  data.setUint16(4, tags.length);
  data.setUint16(6, power * 16);
  data.setUint16(8, Math.log2(power));
  data.setUint16(10, tags.length * 16 - power * 16);

  let offset = header;
  let headAt = -1;

  tags.forEach((name, index) => {
    const content = table(tables, name);
    const record = 12 + index * 16;

    bytes.set(content, offset);

    // `head`'s checksum counts its file-checksum adjustment as zero, which is set last.
    if (name === "head") {
      headAt = offset;
      data.setUint32(offset + 8, 0);
    }

    for (let char = 0; char < 4; char++) {
      data.setUint8(record + char, name.charCodeAt(char));
    }

    data.setUint32(
      record + 4,
      checksum(bytes.subarray(offset, offset + padded(content.byteLength))),
    );
    data.setUint32(record + 8, offset);
    data.setUint32(record + 12, content.byteLength);

    offset += padded(content.byteLength);
  });

  if (headAt >= 0) data.setUint32(headAt + 8, (0xb1b0afba - checksum(bytes)) >>> 0);

  return bytes;
};

// What a PDF's TrueType font program needs (ISO 32000-1, 9.9): the outlines, their metrics and
// the hinting programs. The PDF's own maps replace the cmap.
const embedded = ["head", "hhea", "maxp", "hmtx", "loca", "glyf", "cvt ", "fpgm", "prep"];

/**
 * The font with the outlines of `used` and the glyphs they are built from, and every other glyph
 * empty, under the same numbers. Glyph 0, the box for a missing character, always stays.
 */
export const subset = (font: Font, used: Iterable<number>): Uint8Array => {
  const offsets = offsetsOf(font);
  const glyf = table(font.tables, "glyf");
  const glyphOf = (glyph: number) => glyf.subarray(offsets[glyph], offsets[glyph + 1]);
  const kept = new Set<number>();
  const queue = [0, ...used];

  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (kept.has(next) || next >= font.advances.length) continue;

    kept.add(next);
    queue.push(...componentsOf(glyphOf(next)));
  }

  const size = [...kept].reduce((total, glyph) => total + padded(glyphOf(glyph).byteLength), 0);
  const outlines = new Uint8Array(size);
  const loca = new Uint8Array((font.advances.length + 1) * 4);
  const locaData = view(loca);
  let offset = 0;

  for (let glyph = 0; glyph < font.advances.length; glyph++) {
    locaData.setUint32(glyph * 4, offset);

    if (kept.has(glyph)) {
      outlines.set(glyphOf(glyph), offset);
      offset += padded(glyphOf(glyph).byteLength);
    }
  }

  locaData.setUint32(font.advances.length * 4, offset);

  // Long offsets in `loca`, which `head` announces.
  const head = table(font.tables, "head").slice();

  view(head).setInt16(50, 1);

  return write(
    new Map(
      embedded.flatMap((name): ReadonlyArray<readonly [string, Uint8Array]> => {
        if (name === "head") return [[name, head]];

        if (name === "loca") return [[name, loca]];

        if (name === "glyf") return [[name, outlines]];

        const content = font.tables.get(name);

        return content === undefined ? [] : [[name, content]];
      }),
    ),
  );
};

/** The tables a font needs to be parsed and embedded, so the app carries no more of it. */
export const trim = (bytes: Uint8Array): Uint8Array => {
  const tables = tablesOf(bytes);

  return write(
    new Map(
      [...embedded, "cmap"].flatMap((name): ReadonlyArray<readonly [string, Uint8Array]> => {
        const content = tables.get(name);

        return content === undefined ? [] : [[name, content]];
      }),
    ),
  );
};

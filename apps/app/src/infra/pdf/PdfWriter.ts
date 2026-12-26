import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

import { NunitoFont } from "./NunitoFont.ts";
import { Pdf } from "./Pdf.ts";
import { TrueType } from "./TrueType.ts";

// Writes a `Pdf.Document` in the app's font, Nunito. Each font goes in as a subset with a
// ToUnicode map, so the text can be searched and copied. Characters get codes in the order the
// document first uses them, and a character Nunito lacks, such as an emoji, draws Nunito's box
// but keeps its code, so copying it still gives the character.

export * as PdfWriter from "./PdfWriter.ts";

const load = (base64: string) => TrueType.parse(Result.getOrThrow(Base64.decode(base64)));

const fonts: Record<Pdf.Font, { readonly name: string; readonly font: TrueType.Font }> = {
  regular: { name: "NUNREG+Nunito-Regular", font: load(NunitoFont.regular) },
  bold: { name: "NUNBLD+Nunito-Bold", font: load(NunitoFont.bold) },
};

/** Zero-width joiners and variation selectors shape an emoji. Drawn alone they would be boxes. */
const invisible = (code: number) =>
  code < 0x20 ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0xfe00 && code <= 0xfe0f) ||
  (code >= 0xe0100 && code <= 0xe01ef);

/** The codes of the characters one font draws in this document, from 1, in order of first use. */
type Codes = Map<number, number>;

const codeOf = (codes: Codes, character: number) => {
  const known = codes.get(character);

  if (known !== undefined) return known;

  codes.set(character, codes.size + 1);

  return codes.size;
};

const characters = (text: string) =>
  Array.from(text, (char) => char.codePointAt(0) ?? 0).filter((code) => !invisible(code));

/** The width of `text` at `size`, in points. */
const width = (font: Pdf.Font, size: number, text: string, spacing = 0) => {
  const { font: face } = fonts[font];

  return characters(text).reduce(
    (total, code) =>
      total + (face.advances[face.glyphs.get(code) ?? 0] ?? 0) * (size / face.unitsPerEm) + spacing,
    0,
  );
};

const page = { width: 595.28, height: 841.89 };
const margin = { left: 56, right: 56, top: 60, bottom: 48 };
const indentStep = 16;

interface Look {
  readonly font: Pdf.Font;
  readonly size: number;
  readonly leading: number;
  /** Space above the paragraph, unless it starts a page. */
  readonly before: number;
  readonly soft: boolean;
  /** Stays on the page of the next block's first line. */
  readonly heading: boolean;
}

const looks: Record<Pdf.Style, Look> = {
  title: { font: "bold", size: 20, leading: 26, before: 0, soft: false, heading: true },
  heading: { font: "bold", size: 14, leading: 19, before: 18, soft: false, heading: true },
  subheading: { font: "bold", size: 11, leading: 15, before: 10, soft: false, heading: true },
  body: { font: "regular", size: 10, leading: 14, before: 3, soft: false, heading: false },
  note: { font: "regular", size: 9, leading: 12.5, before: 1, soft: true, heading: false },
};

/** Lines of at most `room` points, broken at spaces, and inside a word only if it is longer. */
const wrap = (text: string, look: Look, room: number): ReadonlyArray<string> =>
  text.split("\n").flatMap((paragraph) => {
    const lines: Array<string> = [];
    let line = "";

    for (const word of paragraph.replace(/\s+/g, " ").trim().split(" ")) {
      const joined = line === "" ? word : `${line} ${word}`;

      if (width(look.font, look.size, joined) <= room) {
        line = joined;
        continue;
      }

      if (line !== "") lines.push(line);

      line = "";

      for (const char of word) {
        if (line !== "" && width(look.font, look.size, line + char) > room) {
          lines.push(line);
          line = "";
        }

        line += char;
      }
    }

    lines.push(line);

    return lines;
  });

const footerLook = looks.note;

/** How wide a block's drawing is, about as a signature on paper. */
const drawingWidth = 150;

const drawnHeight = (drawing: Pdf.Drawing | undefined) =>
  drawing === undefined ? 0 : (drawingWidth * drawing.height) / drawing.width;

const imageGap = 10;

/** One alone may be as wide or high as this, so that a photographed page of handwriting reads. */
const imageAlone = 400;

/** The rows of a block's images in `room` points: two side by side, one alone in its row large. */
const imageRows = (images: ReadonlyArray<Pdf.Image>, room: number) => {
  const cell = (room - imageGap) / 2;

  return Arr.chunksOf(images, 2).map((row) => {
    const [wide, high] = row.length === 1 ? [imageAlone, imageAlone] : [cell, (cell * 4) / 3];

    const placed = row.map((image, index) => {
      const scale = Math.min(wide / image.width, high / image.height);

      return {
        image,
        left: index * (cell + imageGap),
        width: image.width * scale,
        height: image.height * scale,
      };
    });

    return { placed, height: Math.max(...placed.map(({ height }) => height)) + imageGap };
  });
};

/** Lays the blocks out on pages, with the footer and page number on each. */
const flow = (blocks: ReadonlyArray<Pdf.Block>, footer: string) => {
  const footerLines = wrap(footer, footerLook, page.width - margin.left - margin.right - 70);
  const bottom = page.height - margin.bottom - footerLines.length * footerLook.leading - 12;
  const pages: Array<Array<Pdf.Mark>> = [[]];
  let top = margin.top;

  const laid = blocks.map((block) => {
    const look = looks[block.style];
    const left = margin.left + (block.indent ?? 0) * indentStep;

    return {
      look,
      left,
      keep: look.heading || block.keep === true,
      lines: wrap(block.text, look, page.width - margin.right - left),
      drawing: block.drawing,
      rows: imageRows(block.images ?? [], page.width - margin.right - left),
    };
  });

  /** What stands on the page of a block's last line, under it. */
  const under = ({ drawing, rows }: (typeof laid)[number]) =>
    drawnHeight(drawing) + (rows[0]?.height ?? 0);

  const newPage = () => {
    pages.push([]);
    top = margin.top;
  };

  // A kept block needs its own lines, every kept block after it, and the first line of the block
  // that ends the run on one page.
  const needed = (index: number): number => {
    const block = laid[index];

    if (block === undefined) return 0;

    const own =
      block.look.before +
      (block.keep ? block.lines.length : 1) * block.look.leading +
      (block.keep || block.lines.length === 1 ? under(block) : 0);

    return block.keep ? own + needed(index + 1) : own;
  };

  laid.forEach((block, index) => {
    const { look, left, lines, drawing, rows } = block;
    const atTop = top === margin.top;
    const before = atTop ? 0 : look.before;
    const startsRun = laid[index - 1]?.keep !== true;

    // A run taller than a page starts at the top and breaks where it must.
    if (startsRun && !atTop && top + needed(index) > bottom) newPage();
    else top += before;

    lines.forEach((text, line) => {
      const drawn = line === lines.length - 1 ? under(block) : 0;

      if (top + look.leading + drawn > bottom) newPage();

      top += look.leading;
      pages[pages.length - 1]?.push(
        Pdf.Mark.Text({
          left,
          // The baseline sits a quarter of the line height above the line's foot.
          top: top - look.leading / 4,
          font: look.font,
          size: look.size,
          text,
          soft: look.soft,
        }),
      );
    });

    if (drawing !== undefined) {
      pages[pages.length - 1]?.push(Pdf.Mark.Strokes({ left, top, width: drawingWidth, drawing }));
      top += drawnHeight(drawing);
    }

    for (const { placed, height } of rows) {
      if (top + height > bottom) newPage();

      for (const { left: offset, ...image } of placed) {
        pages[pages.length - 1]?.push(
          Pdf.Mark.Image({ ...image, left: left + offset, top: top + imageGap }),
        );
      }

      top += height;
    }

    if (rows.length > 0) top += imageGap;
  });

  return pages.map((marks, index) => {
    const number = `Seite ${String(index + 1)} von ${String(pages.length)}`;
    const firstFooter = page.height - margin.bottom - (footerLines.length - 1) * footerLook.leading;

    return [
      ...marks,
      ...footerLines.map((text, line) =>
        Pdf.Mark.Text({
          left: margin.left,
          top: firstFooter + line * footerLook.leading,
          font: footerLook.font,
          size: footerLook.size,
          text,
          soft: true,
        }),
      ),
      Pdf.Mark.Text({
        left: page.width - margin.right - width(footerLook.font, footerLook.size, number),
        top: firstFooter,
        font: footerLook.font,
        size: footerLook.size,
        text: number,
        soft: true,
      }),
    ];
  });
};

const number = (value: number) => String(Math.round(value * 100) / 100);

const hex = (value: number, digits: number) =>
  value.toString(16).toUpperCase().padStart(digits, "0");

/** UTF-16BE in hex, as ToUnicode and the document's title write text. */
const utf16 = (text: string) =>
  Array.from({ length: text.length }, (_, index) => hex(text.charCodeAt(index), 4)).join("");

const keys: Record<Pdf.Font, string> = { regular: "F1", bold: "F2" };

/** An image's name on its page, by its place among the document's. */
const imageKey = (index: number) => `/P${String(index + 1)}`;

/** A page's content stream, with each font's codes taken from `codes` and its images from `images`. */
const content = (
  marks: ReadonlyArray<Pdf.Mark>,
  codes: Record<Pdf.Font, Codes>,
  images: ReadonlyArray<Pdf.Image>,
) =>
  marks
    .map(
      Pdf.Mark.$match({
        Text: ({ left, top, font, size: wanted, text, soft = false, spacing = 0, fit }) => {
          const natural = width(font, wanted, text, spacing);

          const size = fit === undefined || natural <= fit ? wanted : (wanted * fit) / natural;

          const shown = characters(text)
            .map((code) => hex(codeOf(codes[font], code), 4))
            .join("");

          return [
            "BT",
            soft ? "0.4 g" : "0 g",
            `/${keys[font]} ${number(size)} Tf`,
            `${number((spacing * size) / wanted)} Tc`,
            `1 0 0 1 ${number(left)} ${number(page.height - top)} Tm`,
            `<${shown}> Tj`,
            "ET",
          ].join("\n");
        },
        DashedBox: ({ left, top, width: boxWidth, height }) =>
          [
            "q 0.55 G 1 w [6 4] 0 d",
            `${number(left)} ${number(page.height - top - height)} ${number(boxWidth)} ${number(height)} re S`,
            "Q",
          ].join("\n"),
        // An image fills the unit square, which the matrix stretches.
        Image: ({ left, top, width: wide, height, image }) =>
          `q ${number(wide)} 0 0 ${number(height)} ${number(left)} ${number(page.height - top - height)} cm ${imageKey(images.indexOf(image))} Do Q`,
        // The page's y axis points up and the drawing's down, so the matrix flips it.
        Strokes: ({ left, top, width: drawnWidth, drawing: { width: field, strokes } }) => {
          const scale = drawnWidth / field;

          return [
            `q 0 G 1 J 1 j ${number(1 / scale)} w`,
            `${scale} 0 0 ${-scale} ${number(left)} ${number(page.height - top)} cm`,
            ...strokes
              .map((stroke) =>
                stroke.map(({ x, y }, at) => `${number(x)} ${number(y)} ${at === 0 ? "m" : "l"}`),
              )
              .map((stroke) => `${stroke.join(" ")} S`),
            "Q",
          ].join("\n");
        },
      }),
    )
    .join("\n");

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** An indirect object: a dictionary, or a dictionary with its stream. */
interface PdfObject {
  readonly dictionary: string;
  readonly stream?: Uint8Array;
}

const stream = (dictionary: string, bytes: Uint8Array): PdfObject => ({
  dictionary: `<< /Length ${String(bytes.byteLength)}${dictionary} >>`,
  stream: bytes,
});

const toUnicode = (codes: Codes) => {
  const entries = [...codes].map(
    ([character, code]) => `<${hex(code, 4)}> <${utf16(String.fromCodePoint(character))}>`,
  );

  // A CMap section holds at most 100 entries.
  const sections = Array.from({ length: Math.ceil(entries.length / 100) }, (_, index) => {
    const part = entries.slice(index * 100, index * 100 + 100);

    return `${String(part.length)} beginbfchar\n${part.join("\n")}\nendbfchar`;
  });

  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    ...sections,
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
};

/** A Type 0 font of `codes`, starting at object number `first`: the six objects it needs. */
const fontObjects = (font: Pdf.Font, codes: Codes, first: number): ReadonlyArray<PdfObject> => {
  const { name, font: face } = fonts[font];
  const glyphs = [...codes.keys()].map((character) => face.glyphs.get(character) ?? 0);
  const scale = 1000 / face.unitsPerEm;
  const widths = glyphs.map((glyph) => Math.round((face.advances[glyph] ?? 0) * scale));
  const map = new Uint8Array((glyphs.length + 1) * 2);
  const mapData = new DataView(map.buffer);
  const program = TrueType.subset(face, glyphs);

  glyphs.forEach((glyph, index) => mapData.setUint16((index + 1) * 2, glyph));

  const [left, low, right, high] = face.box.map((value) => Math.round(value * scale));

  return [
    {
      dictionary: `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${String(first + 1)} 0 R] /ToUnicode ${String(first + 4)} 0 R >>`,
    },
    {
      dictionary: `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${String(first + 2)} 0 R /W [1 [${widths.join(" ")}]] /CIDToGIDMap ${String(first + 5)} 0 R >>`,
    },
    {
      dictionary: `<< /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [${String(left)} ${String(low)} ${String(right)} ${String(high)}] /ItalicAngle 0 /Ascent ${String(Math.round(face.ascender * scale))} /Descent ${String(Math.round(face.descender * scale))} /CapHeight ${String(Math.round(face.ascender * scale))} /StemV ${font === "bold" ? "120" : "80"} /FontFile2 ${String(first + 3)} 0 R >>`,
    },
    stream(` /Length1 ${String(program.byteLength)}`, program),
    stream("", ascii(toUnicode(codes))),
    stream("", map),
  ];
};

const pagesOf = (document: Pdf.Document) =>
  Pdf.Document.$match(document, {
    Flow: ({ blocks, footer }) => flow(blocks, footer),
    Sheet: ({ marks }) => [marks],
  });

/** The document as a PDF file. */
export const make = (document: Pdf.Document): Uint8Array => {
  const codes: Record<Pdf.Font, Codes> = { regular: new Map(), bold: new Map() };

  const pages = pagesOf(document);

  const imagesOf = (marks: ReadonlyArray<Pdf.Mark>) =>
    marks.flatMap((mark) => (mark._tag === "Image" ? [mark.image] : []));

  const images = pages.flatMap(imagesOf);
  const contents = pages.map((marks) => ascii(content(marks, codes, images)));
  const used = (["regular", "bold"] as const).filter((font) => codes[font].size > 0);

  // Catalog, page tree and information first, then each font's six objects, the images, the pages.
  const fontsAt = 4;
  const imagesAt = fontsAt + used.length * 6;
  const pagesAt = imagesAt + images.length;

  const resources = used
    .map((font, index) => `/${keys[font]} ${String(fontsAt + index * 6)} 0 R`)
    .join(" ");

  const xObjects = (marks: ReadonlyArray<Pdf.Mark>) =>
    imagesOf(marks)
      .map((image) => images.indexOf(image))
      .map((index) => `${imageKey(index)} ${String(imagesAt + index)} 0 R`)
      .join(" ");

  const objects: ReadonlyArray<PdfObject> = [
    { dictionary: "<< /Type /Catalog /Pages 2 0 R /Lang (de) >>" },
    {
      dictionary: `<< /Type /Pages /Kids [${contents.map((_, index) => `${String(pagesAt + index * 2)} 0 R`).join(" ")}] /Count ${String(contents.length)} >>`,
    },
    { dictionary: `<< /Title <FEFF${utf16(document.title)}> /Producer (Studienbuch) >>` },
    ...used.flatMap((font, index) => fontObjects(font, codes[font], fontsAt + index * 6)),
    ...images.map(({ jpeg, width: wide, height, components }) =>
      stream(
        ` /Type /XObject /Subtype /Image /Width ${String(wide)} /Height ${String(height)} /ColorSpace /${components === 1 ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode`,
        jpeg,
      ),
    ),
    ...contents.flatMap((bytes, index): ReadonlyArray<PdfObject> => [
      {
        dictionary: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(page.width)} ${String(page.height)}] /Resources << /Font << ${resources} >> /XObject << ${xObjects(pages[index] ?? [])} >> >> /Contents ${String(pagesAt + index * 2 + 1)} 0 R >>`,
      },
      stream("", bytes),
    ]),
  ];

  const chunks: Array<Uint8Array> = [ascii("%PDF-1.7\n%âãÏÓ\n")];
  const offsets: Array<number> = [];
  let length = chunks[0]?.byteLength ?? 0;

  const add = (bytes: Uint8Array) => {
    chunks.push(bytes);
    length += bytes.byteLength;
  };

  objects.forEach((object, index) => {
    offsets.push(length);
    add(ascii(`${String(index + 1)} 0 obj\n${object.dictionary}\n`));

    if (object.stream !== undefined) {
      add(ascii("stream\n"));
      add(object.stream);
      add(ascii("\nendstream\n"));
    }

    add(ascii("endobj\n"));
  });

  const xref = length;
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`);

  add(
    ascii(
      `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n${entries.join("")}` +
        `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`,
    ),
  );

  const file = new Uint8Array(length);
  let at = 0;

  for (const chunk of chunks) {
    file.set(chunk, at);
    at += chunk.byteLength;
  }

  return file;
};

import * as Redacted from "effect/Redacted";

// The Notfallkarte as a one-page PDF to print or keep, made on the device, so the code never
// leaves it. PDF's standard fonts need no embedding, and their WinAnsiEncoding holds German's
// letters at their Latin-1 codes. The copy has its line breaks, as these fonts' widths aren't here.

export * as CardPdf from "./CardPdf.ts";

/** The name the browser saves the card under. */
export const fileName = "Studienbuch-Notfallkarte.pdf";

type Font = "regular" | "bold" | "code";

const fontNames: Record<Font, string> = {
  regular: "Helvetica",
  bold: "Helvetica-Bold",
  code: "Courier-Bold",
};

const fontKeys: Record<Font, string> = { regular: "F1", bold: "F2", code: "F3" };

interface Line {
  readonly font: Font;
  readonly size: number;
  /** The baseline, in points from the page's top. */
  readonly top: number;
  readonly text: string;
  readonly soft?: boolean;
}

// A4 portrait, in points. The card is a dashed box to cut out, at the page's top left.
const page = { width: 595.28, height: 841.89 };
const card = { left: 56, top: 56, width: 420, height: 236 };
const inset = 20;

const body = [
  "Mit diesem Code öffnest du dein verschlüsseltes Notizbuch auf",
  "einem neuen Gerät, auch wenn dein altes weg ist. Hast du keine",
  "E-Mail-Adresse angegeben, meldest du dich damit auch an.",
  "Wer den Code hat, kommt auch hinein.",
];

const advice = [
  "Heb die Karte gut auf, zum Beispiel bei deinen Zeugnissen.",
  "Studienbuch fragt dich nie per E-Mail, Nachricht oder Telefon",
  "nach diesem Code. Gib ihn nur in der Studienbuch-App ein.",
];

const lines = (code: string, createdOn: string): ReadonlyArray<Line> => [
  { font: "bold", size: 15, top: 88, text: "Studienbuch · Notfallkarte" },
  { font: "regular", size: 10, top: 105, text: `Erstellt am ${createdOn}`, soft: true },
  { font: "code", size: 18, top: 146, text: code },
  ...body.map((text, index) => ({
    font: "regular" as const,
    size: 10.5,
    top: 182 + index * 15,
    text,
  })),
  ...advice.map((text, index) => ({
    font: "regular" as const,
    size: 9.5,
    top: 252 + index * 13,
    text,
    soft: true,
  })),
];

// PDF strings escape their delimiters; everything else is one byte per letter.
const literal = (text: string) => text.replace(/[\\()]/g, (found) => `\\${found}`);

const show = ({ font, size, top, text, soft = false }: Line) =>
  [
    soft ? "0.35 g" : "0 g",
    "BT",
    `/${fontKeys[font]} ${size} Tf`,
    `${card.left + inset} ${(page.height - top).toFixed(2)} Td`,
    `(${literal(text)}) Tj`,
    "ET",
  ].join("\n");

const content = (code: string, createdOn: string) =>
  [
    "q 0.55 G 1 w [6 4] 0 d",
    `${card.left} ${(page.height - card.top - card.height).toFixed(2)} ${card.width} ${card.height} re S`,
    "Q",
    ...lines(code, createdOn).map(show),
  ].join("\n");

// One byte per UTF-16 unit, so a string's length is its length in the file. Every letter of our
// copy is Latin-1, which WinAnsiEncoding reads alike; anything else would print as "?".
const bytes = (text: string) =>
  Uint8Array.from({ length: text.length }, (_, index) => {
    const unit = text.charCodeAt(index);

    return unit > 0xff ? 0x3f : unit;
  });

/** The card with `code` as its text (`RecoveryCode.text`) and the day it was made. */
export const make = (code: Redacted.Redacted, createdOn: string): Uint8Array => {
  const stream = content(Redacted.value(code), createdOn);

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>`,
    ...(["regular", "bold", "code"] as const).map(
      (font) =>
        `<< /Type /Font /Subtype /Type1 /BaseFont /${fontNames[font]} /Encoding /WinAnsiEncoding >>`,
    ),
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];

  let text = "%PDF-1.4\n";
  const offsets: Array<number> = [];

  objects.forEach((object, index) => {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xref = text.length;
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`);

  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries.join("")}`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  return bytes(text);
};

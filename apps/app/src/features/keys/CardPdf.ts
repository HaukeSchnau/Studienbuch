import * as Redacted from "effect/Redacted";

import { Pdf } from "../../infra/pdf/Pdf.ts";

// The Notfallkarte as a one-page PDF to print or keep, made on the device, so the code never
// leaves it. Its copy keeps the line breaks it had in PDF's standard fonts, which fit the card in
// Nunito too.

export * as CardPdf from "./CardPdf.ts";

/** The name the browser saves the card under. */
export const fileName = "Studienbuch-Notfallkarte.pdf";

interface Line {
  readonly font: Pdf.Font | "code";
  readonly size: number;
  /** The baseline, in points from the page's top. */
  readonly top: number;
  readonly text: string;
  readonly soft?: boolean;
}

// In points from an A4 page's top left. The card is a dashed box to cut out.
const card = { left: 56, top: 56, width: 420, height: 236 };
const inset = 20;

const body = [
  "Mit diesem Code öffnest du dein verschlüsseltes Notizbuch auf",
  "einem neuen Gerät, auch wenn dein altes weg ist. Hast du dein",
  "Konto ohne E-Mail-Adresse angelegt, meldest du dich damit",
  "auch an. Wer den Code hat, kommt auch hinein.",
];

// A card that surely signs in says so. It may belong to an account made with an address, whose
// student would read the sentence above as "not this one".
const signInBody = [
  "Mit diesem Code kommst du in dein Konto und an dein",
  "verschlüsseltes Notizbuch, auch auf einem neuen Gerät und",
  "wenn dein altes weg ist. Wer den Code hat, kommt auch hinein.",
];

const advice = [
  "Heb die Karte gut auf, zum Beispiel bei deinen Zeugnissen.",
  "Studienbuch fragt dich nie per E-Mail, Nachricht oder Telefon",
  "nach diesem Code. Gib ihn nur in der Studienbuch-App ein.",
];

const lines = (code: string, createdOn: string, signsIn: boolean): ReadonlyArray<Line> => [
  { font: "bold", size: 15, top: 88, text: "Studienbuch · Notfallkarte" },
  { font: "regular", size: 10, top: 105, text: `Erstellt am ${createdOn}`, soft: true },
  { font: "code", size: 18, top: 146, text: code },
  ...(signsIn ? signInBody : body).map((text, index) => ({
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

// The code in bold, spaced out a little, so each character stands apart when typed off. Nunito's
// letters differ in width, so a code of wide letters gets smaller to stay on the card.
const mark = ({ font, size, top, text, soft = false }: Line) =>
  Pdf.Mark.Text({
    left: card.left + inset,
    top,
    font: font === "code" ? "bold" : font,
    size,
    text,
    soft,
    spacing: font === "code" ? 1 : 0,
    fit: card.width - 2 * inset,
  });

/**
 * The card with `code` as its text (`RecoveryCode.text`) and the day it was made. `signsIn` for one
 * that signs in for sure, as after its read-back.
 */
export const document = (
  code: Redacted.Redacted,
  createdOn: string,
  signsIn = false,
): Pdf.Document =>
  Pdf.Document.Sheet({
    title: "Studienbuch-Notfallkarte",
    marks: [Pdf.Mark.DashedBox(card), ...lines(Redacted.value(code), createdOn, signsIn).map(mark)],
  });

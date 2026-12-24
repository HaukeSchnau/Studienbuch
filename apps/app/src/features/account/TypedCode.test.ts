import { assert, it } from "@effect/vitest";
import { RecoveryCode } from "@stu/e2ee";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { TypedCode } from "./TypedCode.ts";

/** Types `keys` one at a time from `caret` on, as a keyboard does, and answers field and caret. */
const type = (field: string, caret: number, keys: string) =>
  Array.from(keys).reduce(
    (at, key) => {
      const text = `${at.value.slice(0, at.caret)}${key}${at.value.slice(at.caret)}`;

      return TypedCode.access(at.value, text, { start: at.caret, end: at.caret });
    },
    { value: field, caret },
  );

it("keeps the whole code when it is pasted with blanks around it or between its groups", () => {
  const pasted = ["  DEM0-0000-0000-0000 ", "DEM0 - 0000 - 0000 - 0000", "dem0 0000 0000 0000"].map(
    (text) => TypedCode.access("", text, { start: 0, end: 0 }),
  );

  assert.deepStrictEqual(
    pasted,
    pasted.map(() => ({ value: "DEM0-0000-0000-0000", caret: 19 })),
  );
});

it("keeps the caret behind what is typed in the middle of the code", () => {
  const typed = type("", 0, "abcdefghjk");

  // Two characters in, as Home, Right, Right leave it.
  assert.deepStrictEqual(type(typed.value, 2, "xyz"), { value: "ABXY-ZCDE-FGHJ-K", caret: 6 });
});

it("puts the caret where a character was deleted, and before a hyphen it can't delete", () => {
  const code = "ABCD-EFGH-JK";

  assert.deepStrictEqual(
    [
      TypedCode.access(code, "ABC-EFGH-JK", { start: 4, end: 4 }),
      TypedCode.access(code, "ABCDEFGH-JK", { start: 5, end: 5 }),
    ],
    [
      { value: "ABCE-FGHJ-K", caret: 3 },
      { value: "ABCD-EFGH-JK", caret: 4 },
    ],
  );
});

const none = { start: 0, end: 0 };

const cardText = RecoveryCode.text(
  Redacted.make(Uint8Array.from({ length: 16 }, (_, index) => index * 13 + 5)),
).pipe(Redacted.value);

const opens = (text: string) => {
  const parsed = RecoveryCode.parse(text);

  return Result.isSuccess(parsed) ? "opens" : parsed.failure.reason;
};

it("types the Notfallkarte's code in groups, and the field opens what the typed text opens", () => {
  const typed = [
    cardText,
    cardText.toLowerCase().replaceAll("-", ""),
    `  ${cardText.replaceAll("-", " \u2013 ")} `,
    `${RecoveryCode.qrPrefix}${cardText}`,
    cardText.replaceAll("0", "O").replaceAll("1", "l"),
    `${cardText}7`,
    cardText.slice(0, -1),
    cardText.replace(/.$/u, "\u00dc"),
    `${cardText.slice(0, -1)}${cardText.endsWith("2") ? "3" : "2"}`,
  ];

  assert.deepStrictEqual(
    typed.map((text) => opens(TypedCode.card("", text, none).value)),
    typed.map(opens),
  );
  assert.strictEqual(TypedCode.cardShown(cardText).replaceAll(/[ \n]/gu, "-"), cardText);
  assert.strictEqual(TypedCode.cardShown(cardText).indexOf("\n"), 19);
});

it("keeps the caret behind what is typed or deleted in the middle of the Notfallkarte's code", () => {
  assert.deepStrictEqual(
    [
      // "AB" typed after the first group and its blank, then the last character of a group deleted.
      TypedCode.card("7K4M QX2P 9VHD", "7K4M ABQX2P 9VHD", { start: 5, end: 5 }),
      TypedCode.card("7K4M QX2P", "7K4 QX2P", { start: 4, end: 4 }),
      // A whole group selected and pasted over.
      TypedCode.card("7K4M QX2P 9VHD", "7K4M 1234 9VHD", { start: 5, end: 9 }),
    ],
    [
      { value: "7K4M ABQX 2P9V HD", caret: 7 },
      { value: "7K4Q X2P", caret: 3 },
      { value: "7K4M 1234 9VHD", caret: 9 },
    ],
  );
});

it("draws a line for each character of the Notfallkarte that is still missing", () => {
  assert.strictEqual(TypedCode.cardMissing("7K4M QX"), "__ ____ ____\n____ ____ ____");
  assert.strictEqual(TypedCode.cardMissing(TypedCode.cardShown(`${cardText}7`)), "");
});

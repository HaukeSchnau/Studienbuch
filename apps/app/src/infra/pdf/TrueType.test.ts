import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

import { NunitoFont } from "./NunitoFont.ts";
import { TrueType } from "./TrueType.ts";

const shipped = (face: string) =>
  NodeFS.readFileSync(
    NodePath.join(
      import.meta.dirname,
      `../../../node_modules/@expo-google-fonts/nunito/${face}/Nunito_${face}.ttf`,
    ),
  );

const regular = TrueType.parse(Result.getOrThrow(Base64.decode(NunitoFont.regular)));

const glyph = (char: string) => regular.glyphs.get(char.codePointAt(0) ?? 0) ?? 0;

/** Each glyph's outline length in a font whose `loca` holds long offsets, as `subset` writes. */
const outlines = (font: TrueType.Font) => {
  const loca = font.tables.get("loca") ?? new Uint8Array();
  const data = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);

  return Array.from(
    { length: font.advances.length },
    (_, index) => data.getUint32(index * 4 + 4) - data.getUint32(index * 4),
  );
};

it("carries the Nunito the app ships, so `vp run pdf:font` ran after its last update", () => {
  assert.strictEqual(NunitoFont.regular, Base64.encode(TrueType.trim(shipped("400Regular"))));
  assert.strictEqual(NunitoFont.bold, Base64.encode(TrueType.trim(shipped("700Bold"))));
});

it("maps what students type to glyphs, and an emoji to none", () => {
  for (const char of "’“”–€ğşłÄß") {
    assert.isAbove(glyph(char), 0, char);
  }

  assert.strictEqual(glyph("😀"), 0);
});

it("keeps the glyphs a subset draws and those they are built from, under their numbers", () => {
  const subset = TrueType.parse(TrueType.subset(regular, [glyph("ğ")]));
  const lengths = outlines(subset);
  const kept = lengths.flatMap((length, index) => (length > 0 ? [index] : []));

  assert.strictEqual(subset.advances.length, regular.advances.length);
  assert.deepStrictEqual(subset.advances, regular.advances);
  // The box for a missing character, "ğ" itself, and the "g" and the breve it is built from.
  assert.include(kept, 0);
  assert.include(kept, glyph("ğ"));
  assert.include(kept, glyph("g"));
  assert.isAbove(kept.length, 3);
  assert.strictEqual(lengths[glyph("x")], 0);
});

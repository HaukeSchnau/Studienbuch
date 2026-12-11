import { assert, it } from "@effect/vitest";
import * as Redacted from "effect/Redacted";

import { CardPdf } from "./CardPdf.ts";

const latin1 = (bytes: Uint8Array) => String.fromCharCode(...bytes);

it("writes a PDF whose cross-reference table finds every object, with the code and German letters", () => {
  const code = "ZGWY-6WXJ-9MB6-RY62-G1SN-EM58-T7TN";
  const file = latin1(CardPdf.make(Redacted.make(code), "10.12.2026"));

  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(file)?.[1]);

  assert.isTrue(file.startsWith("%PDF-1.4\n"));
  assert.isTrue(file.startsWith("xref\n", startxref));

  const offsets = [...file.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) =>
    Number(match[1]),
  );

  assert.strictEqual(offsets.length, 7);
  offsets.forEach((offset, index) =>
    assert.isTrue(file.startsWith(`${index + 1} 0 obj\n`, offset)),
  );

  // The content stream's declared length ends exactly at "endstream".
  const stream = /<< \/Length (\d+) >>\nstream\n/.exec(file);
  const start = (stream?.index ?? 0) + (stream?.[0].length ?? 0);

  assert.isTrue(file.startsWith("\nendstream", start + Number(stream?.[1])));
  assert.include(file, `(${code}) Tj`);
  assert.include(file, "(Erstellt am 10.12.2026) Tj");
  assert.include(file, "öffnest");
});

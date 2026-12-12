/// <reference types="node" />
// `vp run pdf:font` writes src/infra/pdf/NunitoFont.ts, the fonts the PDF writer embeds, from the
// Nunito files the app ships natively, trimmed to the tables a PDF needs. A phone app can't read
// its own font files from JavaScript, so they travel in the bundle. Run it after a Nunito update.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { TrueType } from "./src/infra/pdf/TrueType.ts";

const app = import.meta.dirname;
const target = NodePath.join(app, "src/infra/pdf/NunitoFont.ts");

const faces = { regular: "400Regular", bold: "700Bold" };

const encoded = (face: string) =>
  Buffer.from(
    TrueType.trim(
      NodeFS.readFileSync(
        NodePath.join(app, `node_modules/@expo-google-fonts/nunito/${face}/Nunito_${face}.ttf`),
      ),
    ),
  ).toString("base64");

const source = [
  "// Written by `vp run pdf:font` (apps/app/pdf-font.mts) from @expo-google-fonts/nunito. Nunito is",
  "// under the SIL Open Font License 1.1, which allows embedding it in documents.",
  "",
  'export * as NunitoFont from "./NunitoFont.ts";',
  "",
  ...Object.entries(faces).map(([name, face]) => `export const ${name} = "${encoded(face)}";\n`),
].join("\n");

NodeFS.writeFileSync(target, source);

console.log(`wrote ${NodePath.relative(app, target)} (${String(source.length)} bytes)`);

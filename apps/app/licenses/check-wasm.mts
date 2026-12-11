/// <reference types="node" />
// `build:web` runs this on its export, so no release ships a wasm file whose compiled-in libraries
// licenses/native.json doesn't list. CI's Node tests can't export, and the bundle build does.

import * as NodePath from "node:path";

import { NativeLicenses } from "./NativeLicenses.ts";

const unreviewed = NativeLicenses.unreviewed(
  NativeLicenses.wasmOwners(NodePath.join(import.meta.dirname, "../dist")),
);

if (unreviewed.length > 0) {
  console.error(NativeLicenses.unreviewedMessage(unreviewed));
  process.exitCode = 1;
}

import * as Option from "effect/Option";

import generated from "./Licenses.json";

// The open-source packages in the app's bundles and their licence texts. `vp run licenses` in
// apps/app writes Licenses.json from the three platforms' bundles.

export * as Licenses from "./Licenses.ts";

export interface Package {
  /** "react-native@0.88.0", unique, for the route. */
  readonly key: string;
  readonly name: string;
  readonly version: string;
  /** The SPDX expression from its package.json, such as "MIT". */
  readonly license: Option.Option<string>;
  readonly author: Option.Option<string>;
  /** Its LICENSE, NOTICE and similar files, none when it brings no file of its own. */
  readonly texts: ReadonlyArray<string>;
  /** Where the licence lives when the package brings no file of its own, such as its monorepo. */
  readonly source: Option.Option<string>;
}

export const all: ReadonlyArray<Package> = generated.packages.map((each) => ({
  key: `${each.name}@${each.version}`,
  name: each.name,
  version: each.version,
  license: Option.fromNullishOr(each.license),
  author: Option.fromNullishOr(each.author),
  texts: each.texts.flatMap((index) => generated.texts[index] ?? []),
  source: Option.fromNullishOr(each.source),
}));

/**
 * The text with each paragraph's hard line breaks joined, so it wraps to the screen. Indented lines
 * and list items keep their own line.
 */
export const reflow = (text: string) =>
  text
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.replace(/[ \t]*\n(?![ \t]|[-*•]|\(?[0-9a-z]{1,2}[.)] )/gu, " "))
    .join("\n\n");

export const find = (key: string): Option.Option<Package> =>
  Option.fromNullishOr(all.find((each) => each.key === key));

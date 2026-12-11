import * as Option from "effect/Option";

import generated from "./Licenses.json";

// The open-source packages in the app's bundles and the libraries compiled into its builds.
// `vp run licenses` in apps/app writes Licenses.json, and their texts into LicenseTexts.json.

export * as Licenses from "./Licenses.ts";

export type Platform = "ios" | "android" | "web";

export interface Package {
  /** "react-native@0.88.0", unique, for the route. */
  readonly key: string;
  readonly name: string;
  readonly version: Option.Option<string>;
  /** The SPDX expression from its package.json, such as "MIT". */
  readonly license: Option.Option<string>;
  readonly author: Option.Option<string>;
  readonly platforms: ReadonlyArray<Platform>;
  /** Its LICENSE, NOTICE and similar files in LicenseTexts.json, none when it brings no file. */
  readonly texts: ReadonlyArray<number>;
  /** Where the licence lives when the package brings no file of its own, such as its monorepo. */
  readonly source: Option.Option<string>;
}

const platforms: ReadonlyArray<Platform> = ["ios", "android", "web"];

export const all: ReadonlyArray<Package> = generated.packages.map((each) => ({
  key: each.version === null ? each.name : `${each.name}@${each.version}`,
  name: each.name,
  version: Option.fromNullishOr(each.version),
  license: Option.fromNullishOr(each.license),
  author: Option.fromNullishOr(each.author),
  platforms: platforms.filter((platform) => each.platforms.includes(platform)),
  texts: each.texts,
  source: Option.fromNullishOr(each.source),
}));

const names: Record<Platform, string> = { ios: "iOS", android: "Android", web: "Web" };

/** "Alle Plattformen", "iOS und Android", "Nur Web": where a group's packages ship. */
const titleOf = (where: ReadonlyArray<Platform>) => {
  if (where.length === platforms.length) return "Alle Plattformen";

  const [first = "", second] = where.map((platform) => names[platform]);

  return second === undefined ? `Nur ${first}` : `${first} und ${second}`;
};

// Every set of platforms a package can ship on, in the order the screen shows them.
const sets: ReadonlyArray<ReadonlyArray<Platform>> = [
  platforms,
  ["ios", "android"],
  ["ios", "web"],
  ["android", "web"],
  ["ios"],
  ["android"],
  ["web"],
];

export interface Group {
  readonly title: string;
  readonly packages: ReadonlyArray<Package>;
}

/** The packages by the platforms they ship on, those on every platform first. */
export const groups: ReadonlyArray<Group> = sets.flatMap((where) => {
  const packages = all.filter((each) => each.platforms.join() === where.join());

  return packages.length === 0 ? [] : [{ title: titleOf(where), packages }];
});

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

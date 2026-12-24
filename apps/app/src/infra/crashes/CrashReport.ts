import { Crash } from "@stu/api/Crash";
import { Textless } from "@stu/sync";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { BuildInfo } from "../updates/BuildInfo.ts";
import { bundleFile } from "./bundle-file.ts";

// What a report says of an error: its class and where it was thrown, and nothing the error was given
// at run time. A message, a cause, a code, a function's name or a name set on the error can quote a
// decrypted row (ADR 0052).

export * as CrashReport from "./CrashReport.ts";

const isTag = Schema.is(Crash.Tag);
const isPlatformTag = Schema.is(Crash.PlatformTag);
const isFrame = Schema.is(Crash.Frame);
const isRoute = Schema.is(Crash.Route);
const isVersion = Schema.is(Crash.Version);
const isHash = Schema.is(Crash.Hash);
const isBuild = Schema.is(Crash.Build);

/* oxlint-disable anti-slop/no-unknown-parameters -- code can throw any value, and this is where it is read. */

/** The name that the nearest class of an error has, from its prototypes. */
const className = (prototype: unknown): string | undefined => {
  if (!Predicate.isObjectOrArray(prototype)) return undefined;

  const name: unknown = Object.getOwnPropertyDescriptor(prototype, "name")?.value;

  return Predicate.isString(name) ? name : className(Object.getPrototypeOf(prototype));
};

/** The tag of the error class of ours that `prototype` belongs to: a schema, which knows its tag. */
const ownTag = (prototype: unknown): Crash.Report["tag"] | undefined => {
  const made: unknown = Predicate.hasProperty(prototype, "constructor")
    ? prototype.constructor
    : undefined;

  const tag: unknown =
    Schema.isSchema(made) && Predicate.hasProperty(made, "identifier")
      ? made.identifier
      : undefined;

  return isTag(tag) ? tag : undefined;
};

const tagOf = (thrown: unknown): Crash.Report["tag"] => {
  if (!(thrown instanceof Error)) return "Error";

  const prototype: unknown = Object.getPrototypeOf(thrown);
  const own = ownTag(prototype);

  if (own !== undefined) return own;

  // Effect names its own classes by module, as in `effect/sql/SqlError`.
  const named = className(prototype)?.split("/").at(-1);

  if (named !== "Error" && isPlatformTag(named)) return named;

  // The browser and Expo set the name on the error itself, where any text could sit.
  const set: unknown = thrown.name;

  return isPlatformTag(set) ? set : "Error";
};

/**
 * Where a line of a stack points, in each engine's form: `at name (file:1:2)`, `at file:1:2`,
 * Hermes's `at name (address at file:1:2)`, and Firefox's and Safari's `name@file:1:2`.
 */
const placeOf = (line: string) => {
  const { where, row, col } =
    /(?:^|[\s(@])(?<where>[^\s(@]+):(?<row>\d+):(?<col>\d+)\)?$/u.exec(line)?.groups ?? {};

  return where === undefined ? [] : [{ where, line: Number(row), col: Number(col) }];
};

const probe = new Error("the probe's message");

/** Whether this engine writes a message into the stack, as V8 and Hermes do. */
const quotes = String(probe.stack).includes(probe.message);

/**
 * The places in the stack of `thrown`, without those its message imitates: a number there can be a
 * student's. V8 and Hermes write the message before the frames. Firefox and Safari write none, so
 * a line of it can only be there because code put it there.
 */
const placesOf = (thrown: unknown) => {
  if (quotes) return Textless.framesOf(thrown).flatMap(placeOf);

  if (!(thrown instanceof Error) || !Predicate.isString(thrown.stack)) return [];

  const quoted = new Set(thrown.message.split("\n"));

  return thrown.stack
    .split("\n")
    .filter((line) => /^\S*@/u.test(line) && !quoted.has(line))
    .flatMap(placeOf);
};

const here = placesOf(probe)[0]?.where;

/** Where a catcher or a stack says that something happened. */
export interface Place {
  readonly where: string;
  readonly line: number;
  readonly col: number;
}

/** The places in files of ours, as a report names them. */
export const framesOf = (places: ReadonlyArray<Place>): ReadonlyArray<Crash.Frame> =>
  places
    .flatMap(({ where, line, col }) =>
      Option.toArray(Option.map(bundleFile(where, here), (file) => ({ file, line, col }))),
    )
    .filter(isFrame)
    .slice(0, Crash.maxFrames);

const release: Crash.Release = {
  version: isVersion(BuildInfo.version) ? BuildInfo.version : "0.0.0",
  revision: BuildInfo.revision.pipe(Option.filter(isHash), Option.getOrUndefined),
  runtime: BuildInfo.update.pipe(
    Option.flatMap((update) => update.runtimeVersion),
    Option.filter(isHash),
    Option.getOrUndefined,
  ),
  build: BuildInfo.build.pipe(Option.filter(isBuild), Option.getOrUndefined),
};

/** One occurrence of `thrown`, as `kind`'s catcher saw it on the route of `segments` at `now`. */
export const of = (
  kind: Crash.Kind,
  thrown: unknown,
  segments: ReadonlyArray<string>,
  now: number,
  places: ReadonlyArray<Place> = placesOf(thrown),
): Crash.Report => {
  const route = `/${segments.join("/")}`;

  return {
    kind,
    tag: tagOf(thrown),
    frames: framesOf(places),
    route: segments.length > 0 && isRoute(route) ? route : undefined,
    release,
    platform: BuildInfo.platform,
    count: 1,
    hour: DateTime.formatIso(DateTime.makeUnsafe(now)).slice(0, 13),
  };
};
/* oxlint-enable anti-slop/no-unknown-parameters */

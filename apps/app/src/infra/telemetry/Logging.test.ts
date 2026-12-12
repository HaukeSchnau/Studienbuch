import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as TestConsole from "effect/testing/TestConsole";
import { Logging } from "./Logging.ts";

/** A sealed row's plaintext, which only the device holds, cut short as a broken write leaves it. */
const plaintext = "Quendolin Amselreuter: Referat über Kafka";

/**
 * Every string reachable from what the console was given, as a browser's console lets a person
 * expand it: own fields, hidden ones included, and an error's message and stack.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the console takes values of any type
const reachable = (value: unknown, seen: Set<unknown> = new Set()): ReadonlyArray<string> => {
  if (Predicate.isString(value)) return [value];

  if (!Predicate.isObjectOrArray(value) || seen.has(value)) return [];

  seen.add(value);

  return [
    ...(value instanceof Error ? [value.message, value.stack ?? ""] : []),
    ...Object.getOwnPropertyNames(value).flatMap((key) =>
      reachable(Object.getOwnPropertyDescriptor(value, key)?.value, seen),
    ),
  ];
};

it.effect("a failure that quotes an opened row reaches the device's console as its tag only", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const logging = Effect.gen(function* () {
      // The device reads a row's JSON column with `JSON.parse` (`DeviceSchema`), whose failure
      // quotes the start of what it read.
      const cause = yield* Effect.sync(() => {
        // oxlint-disable-next-line effecttsgo/global-json-in-effect -- the device's own read, as above
        JSON.parse(plaintext);
      }).pipe(Effect.as(Cause.empty), Effect.catchCause(Effect.succeed));

      // As the app logs failures: as a cause, as a value, and in an annotation.
      yield* Effect.logWarning("A row didn't decode", cause);
      yield* Effect.logWarning("A row didn't decode", {
        failure: Option.some(Cause.squash(cause)),
      });
      yield* Effect.logWarning("A row didn't decode").pipe(
        Effect.annotateLogs({ failure: Cause.squash(cause), id: "h1" }),
      );

      return yield* TestConsole.logLines;
    }).pipe(Effect.provide(TestConsole.layer));

    // Any atom runtime of the app, as every screen reads and writes through one, and the
    // loggers-only runtime for atoms that need no service.
    const logged = yield* Effect.forEach(
      [Atom.runtime(Layer.empty), Logging.runtime],
      (runtime) =>
        Effect.map(AtomRegistry.getResult(registry, runtime.atom(logging)), (lines) =>
          reachable(lines),
        ),
      { concurrency: 1 },
    ).pipe(Effect.map((each) => each.flat()));

    expect({
      plaintext: logged.filter((text) => text.includes("Quendolin")),
      tag: logged.some((text) => text.includes("SyntaxError")),
      lines: logged.filter((text) => text.includes("didn't decode")).length,
    }).toEqual({ plaintext: [], tag: true, lines: 6 });
  }),
);

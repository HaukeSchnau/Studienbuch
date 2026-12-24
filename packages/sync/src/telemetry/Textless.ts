/**
 * Logs and spans without free text: a failure leaves as its tag, its codes and its frames, never
 * its message or fields, wherever it sits in what was logged. A library's message can quote a
 * value, such as Postgres's detail of a unique key, or `JSON.parse`'s the start of a row's
 * plaintext. The server's telemetry and the app's loggers both write through it.
 *
 * ```ts
 * Effect.provide(program, Textless.loggers);
 * ```
 */
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";

export * as Textless from "./Textless.ts";

/** A code that names a kind of failure, such as SQLSTATE `23505` or Node's `ECONNREFUSED`. */
const failureCode = /^[A-Z0-9_]{2,16}$/u;

/** A Postgres constraint's name, which our migrations choose. */
const constraintName = /^[a-z0-9_]{1,63}$/u;

const frame = /^\s+at /u;

/**
 * The stack frames below a failure's message. V8 writes the message into the stack, a multi-line
 * one included, so the frames start after it; without the message in the stack there are none.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a cause holds failures of any type, and this is where they are read.
export const framesOf = (failure: unknown): ReadonlyArray<string> => {
  if (!Predicate.hasProperty(failure, "stack") || !Predicate.isString(failure.stack)) return [];

  const message =
    Predicate.hasProperty(failure, "message") && Predicate.isString(failure.message)
      ? failure.message
      : "";

  const at = message === "" ? failure.stack.indexOf("\n") : failure.stack.indexOf(message);

  if (at === -1) return [];

  return failure.stack
    .slice(message === "" ? at : at + message.length)
    .split("\n")
    .filter((line) => frame.test(line));
};

/**
 * `failure` as telemetry shows it: its tag, its code and constraint, where it was raised, and the
 * same for what caused it. Its message and fields go.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a cause holds failures of any type, and this is where they are read.
const shown = (failure: unknown, seen: Set<unknown> = new Set()): Error => {
  seen.add(failure);

  const field = (key: string, pattern: RegExp) =>
    Predicate.hasProperty(failure, key) &&
    Predicate.isString(failure[key]) &&
    pattern.test(failure[key])
      ? [failure[key]]
      : [];

  const tag =
    Predicate.hasProperty(failure, "_tag") && Predicate.isString(failure._tag)
      ? failure._tag
      : failure instanceof Error
        ? failure.name
        : "Defect";

  const cause = Predicate.hasProperty(failure, "cause") ? failure.cause : undefined;

  const error = new Error(
    [...field("code", failureCode), ...field("constraint", constraintName)].join(" "),
    { cause: cause === undefined || seen.has(cause) ? undefined : shown(cause, seen) },
  );

  error.name = tag;

  error.stack = [`${tag}: ${error.message}`, ...framesOf(failure)].join("\n");

  return error;
};

/** `cause` with each failure and defect as `shown`, each keeping its annotations. */
export const withoutText = <E>(cause: Cause.Cause<E>): Cause.Cause<unknown> =>
  Cause.fromReasons(
    cause.reasons.flatMap(
      (reason): ReadonlyArray<Cause.Reason<unknown>> =>
        Cause.annotate(
          reason._tag === "Fail"
            ? Cause.fail(shown(reason.error))
            : reason._tag === "Die"
              ? Cause.die(shown(reason.defect))
              : Cause.fromReasons([reason]),
          Cause.reasonAnnotations(reason),
        ).reasons,
    ),
  );

/** How many levels of arrays and objects `value` looks into. Logged values are a level or two. */
const deepest = 8;

/** What `value` leaves of an object below `deepest`, where it no longer looks for failures. */
const tooDeep = "(too deep)";

/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns, anti-slop/no-known-value-widening -- logs and spans take values of any type, and this is where they are read. */
/**
 * `input` with every failure in it as `shown` and every cause as `withoutText` leaves them, such as
 * an error in an `Option`, an array or an exit. Below `deepest` levels an object leaves as
 * `tooDeep`. A container without a failure stays the same value, one with a failure becomes a
 * copy with the same prototype. Maps, sets and binary data pass as they are.
 */
export const value = (input: unknown): unknown => walk(input, 0);

const walk = (input: unknown, level: number): unknown => {
  if (Cause.isCause(input)) return withoutText(input);

  if (input instanceof Error) return shown(input);

  if (!Predicate.isObjectOrArray(input) || ArrayBuffer.isView(input)) return input;

  if (level === deepest) return tooDeep;

  if (Array.isArray(input)) {
    const parts = input.map((part) => walk(part, level + 1));

    return parts.every((part, index) => part === input[index]) ? input : parts;
  }

  const entries = Object.entries(input);
  const parts = entries.map(([key, part]) => [key, walk(part, level + 1)] as const);

  return parts.every(([, part], index) => part === entries[index]?.[1])
    ? input
    : Object.assign(Object.create(Object.getPrototypeOf(input)), Object.fromEntries(parts));
};
/* oxlint-enable anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns, anti-slop/no-known-value-widening */

/**
 * `fiber` as a logger sees it, with `annotations` as its log annotations. A logger reads them
 * through `getRef`; everything else stays the fiber's.
 */
export const withAnnotations = (
  fiber: Fiber.Fiber<unknown, unknown>,
  // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- Effect's own type of log annotations
  annotations: Readonly<Record<string, unknown>>,
): Fiber.Fiber<unknown, unknown> =>
  Object.create(fiber, {
    getRef: {
      value: <A>(reference: Context.Reference<A>) =>
        reference === References.CurrentLogAnnotations ? annotations : fiber.getRef(reference),
    },
  });

/** `fiber` with its log annotations as `value` leaves them. */
const annotated = (fiber: Fiber.Fiber<unknown, unknown>) => {
  const annotations = fiber.getRef(References.CurrentLogAnnotations);
  const textless = value(annotations);

  return textless === annotations || !Predicate.isObject(textless)
    ? fiber
    : withAnnotations(fiber, textless);
};

/** `logger`, given each log line's message, cause and annotations as `value` leaves them. */
export const logger = <Output>(logger: Logger.Logger<unknown, Output>) =>
  Logger.make<unknown, Output>((options) =>
    logger.log({
      ...options,
      fiber: annotated(options.fiber),
      cause: withoutText(options.cause),
      message: value(options.message),
    }),
  );

/** The current loggers, each as `logger` wraps it. */
export const loggers = Layer.effectContext(
  Effect.map(Logger.CurrentLoggers, (current) =>
    Context.make(Logger.CurrentLoggers, new Set([...current].map(logger))),
  ),
);

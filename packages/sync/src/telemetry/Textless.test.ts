import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Textless } from "./Textless.ts";

/** A failure whose message quotes a value, as a library's can. */
class QueryFailed extends Schema.TaggedError<QueryFailed, { readonly brand: unique symbol }>()(
  "Test.QueryFailed",
  {
    address: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message() {
    // A second line that looks like a stack frame, as a quoted body can hold.
    return `Query failed for ${this.address}\n    at ${this.address} (body.json:1:1)`;
  }
}

const address = "quendolin.amselreuter@example.test";

// Postgres's error for a unique key names the row's value in its detail.
const postgres = Object.assign(
  new Error('duplicate key value violates unique constraint "auth_user_email_key"'),
  { code: "23505", constraint: "auth_user_email_key", detail: `Key (email)=(${address})` },
);

describe("Textless.withoutText", () => {
  it("keeps a failure's tag, code, constraint and frames, and drops its messages and fields", () => {
    const shown = QueryFailed.make({ address, cause: postgres }).pipe(
      Cause.fail,
      Textless.withoutText,
      Cause.pretty,
    );

    expect({
      head: shown.split("\n")[0],
      cause: shown.includes("[cause]: Error: 23505 auth_user_email_key"),
      frames: shown.includes("Textless.test.ts"),
      address: shown.includes(address),
      message: shown.includes("duplicate key"),
    }).toEqual({
      head: "Test.QueryFailed: ",
      cause: true,
      frames: true,
      address: false,
      message: false,
    });
  });
});

/** `failure` nested `depth` levels deep in objects. */
const nested = (failure: Error, depth: number): object =>
  depth === 0 ? { failure } : { inner: nested(failure, depth - 1) };

describe("Textless.value", () => {
  it("rewrites every failure in a value, however it is held, and keeps the rest", () => {
    const failure = new Error(address);
    const kept = { mutationId: 7, mutator: "Homework.add", ids: ["h1"] };

    const shown = Textless.value({
      kept,
      option: Option.some(failure),
      array: [failure],
      cause: Cause.fail(QueryFailed.make({ address, cause: postgres })),
      exit: Exit.die(failure),
      deep: nested(failure, 20),
    });

    const text = Formatter.format(shown);

    expect({
      address: text.includes(address),
      tag: text.includes("Test.QueryFailed"),
      code: text.includes("23505"),
      kept: Predicate.hasProperty(shown, "kept") && shown.kept === kept,
      option: Predicate.hasProperty(shown, "option") && Option.isOption(shown.option),
    }).toEqual({ address: false, tag: true, code: true, kept: true, option: true });
  });

  it("leaves a value without a failure as the same value", () => {
    const logged = { mutationId: 7, ids: ["h1"], when: Option.some(1), bytes: new Uint8Array(4) };

    expect(Textless.value(logged)).toBe(logged);
  });
});

describe("Textless.loggers", () => {
  it.effect("writes no failure's text from a log line's message, cause or annotations", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];

      const capture = Logger.make((options) => {
        lines.push(Logger.formatJson.log(options), Cause.pretty(options.cause));
      });

      const failure = QueryFailed.make({ address, cause: postgres });

      yield* Effect.logWarning(
        "A round failed on the device",
        { failure: Option.some(failure) },
        Cause.fail(failure),
      ).pipe(
        Effect.annotateLogs({ reason: failure, mutationId: 7 }),
        Effect.provide(
          Layer.provide(Textless.loggers, Logger.layer([capture], { mergeWithExisting: false })),
        ),
      );

      const text = lines.join("\n");

      expect({
        address: text.includes(address),
        message: text.includes("Query failed"),
        tag: text.includes("Test.QueryFailed"),
        id: text.includes(`"mutationId":7`),
      }).toEqual({ address: false, message: false, tag: true, id: true });
    }),
  );
});

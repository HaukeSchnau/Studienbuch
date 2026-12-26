/**
 * Runs before every test file of every project. Vitest's `expect` and chai's `assert` compare two
 * objects by the properties they list, and some values list none: a calendar date, a time in a
 * zone, a `Redacted`. Any two of those were equal, so a test that compared dates proved nothing.
 */
import { assert, chai, expect } from "@effect/vitest";
import * as Redacted from "effect/Redacted";

/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-object-parameters, anti-slop/no-runtime-typeof -- the libraries hand over whatever a test compares */

type Same = (left: unknown, right: unknown) => boolean;

const tagOf = (value: object) => Object.prototype.toString.call(value);

/** What `value` holds without listing it, beside its kind. */
const inside = (value: object): readonly [kind: string, held: unknown] | undefined => {
  if (Redacted.isRedacted(value)) return ["Redacted", Redacted.value(value)];

  const tag = tagOf(value);

  // Temporal's own classes and the records of temporal-polyfill/fns, whose JSON is the whole value.
  return tag.startsWith("[object Temporal.") ? [tag, JSON.stringify(value)] : undefined;
};

/**
 * An object of a class of its own that lists nothing, so two of them would pass as equal whatever
 * they hold. Lists, maps and sets have an iterator, which both libraries read.
 */
const isClosed = (value: object) =>
  tagOf(value) === "[object Object]" &&
  ![null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
  Object.keys(value).length === 0 &&
  !(Symbol.iterator in value);

/** Whether both hold the same, or nothing for values that the library compares well itself. */
const compare = (left: unknown, right: unknown, same: Same): boolean | undefined => {
  if (left === right || typeof left !== "object" || typeof right !== "object") return undefined;

  if (left === null || right === null) return undefined;

  const [one, other] = [inside(left), inside(right)];

  if (one !== undefined && other !== undefined)
    return one[0] === other[0] && same(one[1], other[1]);

  if (one !== undefined || other !== undefined) return false;

  if (isClosed(left) && isClosed(right)) {
    assert.fail(
      `Two objects of ${left.constructor.name} can't be compared, because they list no properties. Compare what they hold, or teach tools/test-comparisons to read it.`,
    );
  }

  return undefined;
};

expect.addEqualityTesters([
  function (left, right, testers) {
    return compare(left, right, (one, other) => this.equals(one, other, testers));
  },
]);

/** chai compares two errors by name, message and code only, so a tagged error's fields passed. */
const fieldsOf = (error: Error) => Object.assign({ cause: error.cause }, error);

const { eql } = chai.util;

const deepEqual = (left: unknown, right: unknown): boolean =>
  eql(left, right, {
    comparator: (one: unknown, other: unknown) => {
      const compared = compare(one, other, deepEqual);

      if (compared !== undefined) return compared;

      return one !== other &&
        one instanceof Error &&
        other instanceof Error &&
        !deepEqual(fieldsOf(one), fieldsOf(other))
        ? false
        : null;
    },
  });

chai.config.deepEqual = deepEqual;

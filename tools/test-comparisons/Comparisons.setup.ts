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

// The records of temporal-polyfill/fns whose JSON is their whole value. That of a month or of a
// day in a year leaves a part out. The libraries read Temporal's own classes themselves.
const whole =
  /^\[object Temporal\.(?:PlainDate|PlainTime|PlainDateTime|Instant|ZonedDateTime|Duration)Record\]$/u;

/** What `value` holds without listing it, beside its kind. */
const inside = (value: unknown): readonly [kind: string, held: unknown] | undefined => {
  if (typeof value !== "object" || value === null) return undefined;

  if (Redacted.isRedacted(value)) return ["Redacted", Redacted.value(value)];

  const tag = tagOf(value);

  return whole.test(tag) ? [tag, JSON.stringify(value)] : undefined;
};

/**
 * An object of a class of its own that lists nothing, so two of them would pass as equal whatever
 * they hold. Lists, maps and sets have an iterator, which both libraries read.
 */
const isClosed = (value: unknown): value is object =>
  typeof value === "object" &&
  value !== null &&
  /^\[object (?:Object|Temporal\.\w+Record)\]$/u.test(tagOf(value)) &&
  ![null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
  !Reflect.ownKeys(value).some((key) => Object.prototype.propertyIsEnumerable.call(value, key)) &&
  !(Symbol.iterator in value);

// The pairs whose insides are being compared. One that comes up again inside itself is a cycle, and
// says nothing new.
const open: Array<readonly [left: unknown, right: unknown]> = [];

const sameInside = (left: unknown, right: unknown, same: () => boolean): boolean => {
  if (open.some(([one, other]) => one === left && other === right)) return true;
  open.push([left, right]);

  try {
    return same();
  } finally {
    open.pop();
  }
};

/**
 * False when the two hold different things. Never true: whether they are equal is up to the
 * library, which goes on to compare what they list.
 */
const compare = (left: unknown, right: unknown, same: Same): false | undefined => {
  if (left === right) return undefined;
  const [one, other] = [inside(left), inside(right)];

  if (one === undefined && other === undefined) {
    // Beside an object that lists nothing because it is empty, it would pass as empty too.
    if (isClosed(left) !== isClosed(right)) return false;

    if (isClosed(left) && isClosed(right)) {
      assert.fail(
        `Two objects of ${left.constructor.name} can't be compared, because they list no properties. Compare what they hold, or teach tools/test-comparisons to read it.`,
      );
    }

    return undefined;
  }

  return one !== undefined &&
    other !== undefined &&
    one[0] === other[0] &&
    sameInside(left, right, () => same(one[1], other[1]))
    ? undefined
    : false;
};

expect.addEqualityTesters([
  function (left, right, testers) {
    // Strictly, as a tester isn't told whether `toEqual` or `toStrictEqual` asks.
    return compare(left, right, (one, other) => this.equals(one, other, testers, true));
  },
]);

/** What chai leaves out of an error, of which it compares the name, the message and the code. */
const fieldsOf = (error: Error) =>
  Object.assign(
    { cause: error.cause, errors: error instanceof AggregateError ? error.errors : undefined },
    error,
  );

const { eql } = chai.util;

/**
 * Whether two sets or maps hold the same, in any order. Chai lines their entries up by their text,
 * and that is the same for any two dates.
 */
const sameEntries = (left: Iterable<unknown>, right: Iterable<unknown>) => {
  const rest = [...right];

  return (
    [...left].every((entry) => {
      const at = rest.findIndex((other) => deepEqual(entry, other));

      return at !== -1 && rest.splice(at, 1).length === 1;
    }) && rest.length === 0
  );
};

const deepEqual = (left: unknown, right: unknown): boolean =>
  eql(left, right, {
    comparator: (one: unknown, other: unknown) => {
      if (compare(one, other, deepEqual) === false) return false;

      if (
        (one instanceof Set && other instanceof Set) ||
        (one instanceof Map && other instanceof Map)
      ) {
        return sameInside(one, other, () => sameEntries(one, other));
      }

      return one !== other &&
        one instanceof Error &&
        other instanceof Error &&
        !sameInside(one, other, () => deepEqual(fieldsOf(one), fieldsOf(other)))
        ? false
        : null;
    },
  });

chai.config.deepEqual = deepEqual;

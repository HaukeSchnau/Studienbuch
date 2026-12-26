import { Absence, Grade, Homework, type Studienbuch } from "@stu/core";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// How refused changes hang together. A signature, a tick or an edit of an entry whose creation was
// refused too fails only because the entry isn't there, and its own reason blames another device.

export * as RefusedEntries from "./RefusedEntries.ts";

/** A refused change and those that could only fail with it, in the order they were made. */
export interface Group {
  readonly rejected: Outbox.Rejected;
  readonly hanging: ReadonlyArray<Outbox.Rejected>;
}

/** The changes that bring an entry about, under the id its later changes name. */
const creates: ReadonlySet<string> = new Set([
  Homework.create.name,
  Grade.record.name,
  Grade.enter.name,
  Grade.add.name,
  Absence.record.name,
  Absence.enter.name,
]);

const decodeEntry = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));

const entryOf = ({ args }: Outbox.Rejected) =>
  Option.getOrUndefined(Option.map(decodeEntry(args), ({ id }) => id));

/** Whether a refused change is about the entry `id`, so its note says what became of that entry. */
export const isAbout = (rejected: Outbox.Rejected, id: string): boolean => entryOf(rejected) === id;

/** One group per card: each refused creation with what hangs on it, and every other change alone. */
export const groups = (refusals: ReadonlyArray<Outbox.Rejected>): ReadonlyArray<Group> => {
  const created = new Set(
    refusals.flatMap((each) => (creates.has(each.name) ? [entryOf(each)] : [])),
  );

  const hangs = (each: Outbox.Rejected) =>
    !creates.has(each.name) && entryOf(each) !== undefined && created.has(entryOf(each));

  return refusals.flatMap((rejected) =>
    hangs(rejected)
      ? []
      : [
          {
            rejected,
            hanging: creates.has(rejected.name)
              ? refusals.filter((each) => hangs(each) && entryOf(each) === entryOf(rejected))
              : [],
          },
        ],
  );
};

/**
 * What the card of `rejected` offers. A restore that waits for the student's decision about a newer
 * version offers nothing: a retry would change nothing yet, and "Verwerfen" drops the only copy.
 */
export const offers = (
  rejected: Outbox.Rejected,
  area: {
    readonly canRetry: (rejected: Outbox.Rejected) => boolean;
    readonly waits?: ((rejected: Outbox.Rejected) => boolean) | undefined;
  },
): { readonly retry: boolean; readonly dismiss: boolean } =>
  area.waits?.(rejected) === true
    ? { retry: false, dismiss: false }
    : { retry: area.canRetry(rejected), dismiss: true };

const missing: ReadonlySet<string> = new Set([
  "Homework.NotFound",
  "Grade.NotFound",
  "Absence.NotFound",
] satisfies ReadonlyArray<Studienbuch.RefusalTag>);

/**
 * Whether the change was refused for want of an entry that `holds` finds on the device now, as after
 * a retry of its creation. Nobody deleted it then, and a retry can work.
 */
export const isBack = (rejected: Outbox.Rejected, holds: (id: string) => boolean): boolean => {
  const id = entryOf(rejected);

  return missing.has(rejected.reason._tag) && id !== undefined && holds(id);
};

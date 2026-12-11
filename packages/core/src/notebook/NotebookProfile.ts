/**
 * Profil: what the student says about themself in one notebook. It is encrypted, so the display
 * name never reaches the server, and the account's own name stays empty. The onboarding and Profil
 * write it with `notebookProfile.update`.
 */
import { Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Text } from "../text/Text.ts";
import { Notebook } from "./Notebook.ts";

export * as NotebookProfile from "./NotebookProfile.ts";

/** The name the app greets the student with. */
export const DisplayName = Text.NonBlank.check(Schema.isMaxLength(80));

export type DisplayName = typeof DisplayName.Type;

/** One per notebook, under the notebook's id, so two offline devices write the same row. */
export const Row = Sync.table("NotebookProfile", {
  class: "encrypted",
  ids: "spaceId",
  fields: {
    displayName: Schema.optional(DisplayName),
    /** Volljährig, as the student states it. Absent in a profile written before it was asked. */
    adult: Schema.optional(Schema.Boolean),
  },
  writableBy: { notebook: ["owner"] },
});

export type Row = Sync.Row<typeof Row>;

/** Only the given answers have a key, as `Tx.patch` removes a field given as `undefined`. */
const Changes = Schema.Struct({
  notebook: Notebook.Id,
  displayName: Schema.optionalKey(DisplayName),
  adult: Schema.optionalKey(Schema.Boolean),
});

/**
 * Writes the given answers and keeps the rest, also fields a newer app added. A device that
 * rebases reruns it on the new base, so a change another device made meanwhile to a field this
 * one didn't give survives.
 */
const write = Effect.fn("NotebookProfile.write")(function* ({
  notebook,
  ...given
}: typeof Changes.Type) {
  const tx = yield* Tx.Service;
  const id = Sync.idIn(Row, notebook);
  const existing = yield* tx.get(Row, notebook, id);

  yield* Option.isNone(existing)
    ? tx.insert(Row, notebook, id, given)
    : tx.patch(Row, notebook, id, given);
});

/** Sets the profile's answers the student changed: the first start's, or an edit's from Profil. */
export const update = Sync.mutator("notebookProfile.update", {
  version: 1,
  args: Changes,
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: write,
});

/**
 * Sets both answers. The app writes with {@link update} now; this one stays so commands the
 * previous release queued still replay, until the engine can upgrade a queued command.
 */
export const set = Sync.mutator("notebookProfile.set", {
  version: 1,
  args: Schema.Struct({
    notebook: Notebook.Id,
    displayName: DisplayName,
    adult: Schema.Boolean,
  }),
  writes: [Row],
  spaces: (args) => [args.notebook],
  run: write,
});

import { CourseHistory, Enrollment, Notebook } from "@stu/core";
import { DeviceDatabase, DeviceSchema, SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";

// The notebook's copy of each Kurswahl (`CourseHistory`), which every device of the student writes
// from the Kurswahlen it holds. The server deletes a school year's Kurswahlen once it is over
// (M5.18), and the copy keeps its terms in Noten and the Abitur projection.

export * as CourseHistoryState from "./CourseHistoryState.ts";

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  history: DeviceSchema.decodeView(CourseHistory.Row),
};

/** A `keep` the device owes the notebook. */
export type Copy = typeof CourseHistory.keep.args.Type;

/**
 * The copies the notebook lacks: each Kurswahl the device holds whose copy is missing or differs
 * (`CourseHistory.unkept`). None while the student hasn't answered a refused copy, so a copy the
 * server refuses goes out again only once they retry or dismiss it, not on every round.
 */
const read = Effect.gen(function* () {
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return [];

  const refusals = yield* SyncClient.refusals.run();

  if (refusals.some((each) => each.name === CourseHistory.keep.name)) return [];

  const ofNotebook = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.id);

  const enrollments = ofNotebook(
    yield* Effect.flatMap(db.select().from(Device.Enrollment), decode.enrollment),
  );

  const kept = ofNotebook(
    yield* Effect.flatMap(db.select().from(Device.CourseHistory), decode.history),
  ).flatMap((row) => row.enrollments);

  return CourseHistory.unkept(enrollments, kept).map(
    ({ termId, gradeLevel, classId, courseIds }): Copy => ({
      notebook: Notebook.Id.make(notebook.id),
      termId,
      gradeLevel,
      classId,
      courseIds,
    }),
  );
});

/** {@link read} as a live query, again whenever a Kurswahl, the copy or a refusal changes. */
export const owed = SyncQuery.read({
  tables: [Notebook.Row, Enrollment.Row, CourseHistory.Row],
  queries: [SyncClient.refusals],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

const owedBy = Atom.family((accountId: string) => SyncQuery.family(runtime(accountId), owed)());

/**
 * Writes each copy, in the engine's scope so a rerun of the atom can't cut a write short. A copy
 * the device can't write, as when its row from another device doesn't open here yet, waits for
 * the next change; the failure's tag goes to the log.
 */
export const write = (copies: ReadonlyArray<Copy>) =>
  Effect.forEach(
    copies,
    (copy) =>
      Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(CourseHistory.keep, copy)).pipe(
        Effect.catch((error) =>
          Effect.logWarning("The notebook's copy of a Kurswahl wasn't written", {
            reason: error._tag,
          }),
        ),
        AccountEngine.inEngineScope,
      ),
    { concurrency: 1, discard: true },
  );

/**
 * Keeps the notebook's copy of each Kurswahl on this device whenever one is missing or differs,
 * while the device holds the notebook's key, as every encrypted write. Mounted while the account
 * is signed in.
 */
export const keep = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Option.contains(NotebookKeys.unlocked(get(KeysState.status(accountId))), true)
      ? write(
          get(owedBy(accountId)).pipe(
            AsyncResult.value,
            Option.getOrElse((): ReadonlyArray<Copy> => []),
          ),
        )
      : Effect.void,
  ),
);

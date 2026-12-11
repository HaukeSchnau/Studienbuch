import { CourseHistory, Enrollment, Notebook } from "@stu/core";
import { DeviceDatabase, DeviceSchema, SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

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
  // As the outbox stores a command's arguments: the mutator's JSON codec.
  refused: Schema.decodeUnknownOption(Schema.toCodecJson(CourseHistory.keep.args)),
  waiting: Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.String }))),
};

/** A `keep` the device owes the notebook. */
export type Copy = typeof CourseHistory.keep.args.Type;

/**
 * The copies the notebook lacks: each Kurswahl the server confirmed whose copy is missing or
 * differs (`CourseHistory.unkept`), so a choice it may still refuse isn't copied. A copy the server
 * refused counts as kept until the student retries or dismisses it; a newer Kurswahl still goes.
 */
const read = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return [];

  const ofNotebook = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.id);

  const waiting = new Set(
    (yield* Effect.flatMap(
      sql`select id from pending_row where space = ${notebook.id} and tbl = ${Enrollment.Row.name}`,
      decode.waiting,
    )).map(({ id }) => id),
  );

  const enrollments = ofNotebook(
    yield* Effect.flatMap(db.select().from(Device.Enrollment), decode.enrollment),
  ).filter(({ id }) => !waiting.has(id));

  const kept = ofNotebook(
    yield* Effect.flatMap(db.select().from(Device.CourseHistory), decode.history),
  ).flatMap((row) => row.enrollments);

  const refused = (yield* SyncClient.refusals.run()).flatMap((each) =>
    each.name === CourseHistory.keep.name ? Option.toArray(decode.refused(each.args)) : [],
  );

  return CourseHistory.unkept(enrollments, [...kept, ...refused]).map(
    ({ termId, gradeLevel, classId, courseIds }): Copy => ({
      notebook: Notebook.Id.make(notebook.id),
      termId,
      gradeLevel,
      classId,
      courseIds,
    }),
  );
});

/** {@link read} as a live query, rerun when a Kurswahl, its wait, the copy or a refusal changes. */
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

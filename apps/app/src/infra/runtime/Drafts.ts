import type { SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { PhotoDrafts } from "../photos/PhotoDrafts.ts";

// What the student wrote into a form and hasn't entered. It waits in the account's own store
// (`Kept.atom`), and a homework's photos beside it (`PhotoDrafts`).

export * as Drafts from "./Drafts.ts";

/** How each form's key starts in that store. */
export const forms = {
  homework: "homework-touched-",
  grade: "grade-touched-",
  absence: "absence-new-",
} as const;

/** The `Reactivity` key of a form that starts to hold something or no longer does. */
export const changed = "drafts";

/** The keys of the forms that hold something, which signing out would lose. */
export const query: SyncQuery.SyncQuery<void, ReadonlyArray<string>, SqlError.SqlError> = {
  keys: [changed, ...PhotoDrafts.query.keys],
  run: Effect.fn("Drafts.query")(function* () {
    const sql = yield* SqlClient.SqlClient;
    // It makes the store's table, which an account that never opened a form may lack.
    yield* Effect.provide(Effect.void, KeyValueStore.layerSql());

    const rows = yield* sql<{ readonly key: string }>`
      select id as key from effect_key_value_store
      where ${sql.or(Object.values(forms).map((start) => sql`id glob ${`${start}*`}`))}
      union
      select ${forms.homework} || draft from homework_draft_photo
      order by key
    `;

    return rows.map(({ key }) => key);
  }),
};

import type { SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { PhotoDrafts } from "../photos/PhotoDrafts.ts";

// What the student wrote into a form and hasn't entered. It waits in the account's own store
// (`Kept.atom`), and a homework's photos beside it (`PhotoDrafts`).

export * as Drafts from "./Drafts.ts";

/**
 * How each form's key starts in that store. The steps from Profil, from Noten and for the next Halbjahr
 * aren't here: they empty their draft whenever they open, so nobody gets back to a left one anyway.
 */
export const forms = {
  start: "onboarding-draft",
  homework: "homework-touched-",
  grade: "grade-touched-",
  absence: "absence-new-",
} as const;

/** What the first start keeps beside the answers: its step, the way past the card, and the term. */
const beside: ReadonlySet<string> = new Set(["step", "card", "termId"]);

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.StructWithRest(
      Schema.Struct({ base: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)) }),
      [Schema.Record(Schema.String, Schema.Json)],
    ),
  ),
);

/**
 * Whether a form's value, as the store holds it, has something the student entered. A text typed and
 * emptied again is nothing, unless the entry had one (`DraftBase.Base`).
 */
export const holds = (stored: string): boolean =>
  Option.exists(decode(stored), ({ base = {}, ...answers }) =>
    Object.entries(answers).some(
      ([field, answer]) =>
        !beside.has(field) && answer !== null && (answer !== "" || (base[field] ?? "") !== ""),
    ),
  );

/** The `Reactivity` key of a form that starts to hold something or no longer does. */
export const changed = "drafts";

/** The keys of the forms that hold something, which signing out would lose. */
export const query: SyncQuery.SyncQuery<void, ReadonlyArray<string>, SqlError.SqlError> = {
  keys: [changed, ...PhotoDrafts.query.keys],
  run: Effect.fn("Drafts.query")(function* () {
    const sql = yield* SqlClient.SqlClient;
    // It makes the store's table, which an account that never opened a form may lack.
    yield* Effect.provide(Effect.void, KeyValueStore.layerSql());

    // The store keeps a text as its bytes.
    const kept = yield* sql<{ readonly key: string; readonly value: string }>`
      select id as key, cast(value as text) as value from effect_key_value_store
      where ${sql.or(Object.values(forms).map((start) => sql`id glob ${`${start}*`}`))}
    `;

    const photos = yield* sql<{ readonly key: string }>`
      select distinct ${forms.homework} || draft as key from homework_draft_photo
    `;

    const written = kept.filter(({ value }) => holds(value));

    return [...new Set([...written, ...photos].map(({ key }) => key))].sort();
  }),
};

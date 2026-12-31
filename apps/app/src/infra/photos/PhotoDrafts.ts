import { Attachments } from "@stu/sync";
import type { SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { Photos } from "./Photos.ts";

// The photos in a form that isn't sent yet, in the account's own database, which a public computer
// keeps in memory. They are sealed as they go out later, so nothing is encoded twice.

export * as PhotoDrafts from "./PhotoDrafts.ts";

const table = "homework_draft_photo";

const Ref = Schema.fromJsonString(Attachments.Ref);
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ ref: Ref })));
const encodeRef = Schema.encodeEffect(Ref);

/** The photos of `draft`, in the order they were chosen. */
export const refs = Effect.fnUntraced(function* (draft: string) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* Effect.orDie(
    decodeRows(
      yield* sql`select ref from homework_draft_photo where draft = ${draft} order by rowid`,
    ),
  );

  return rows.map(({ ref }) => ref);
});

/** `refs` for a screen, again whenever a draft's photos change. */
export const query: SyncQuery.SyncQuery<
  string,
  ReadonlyArray<Attachments.Ref>,
  SqlError.SqlError
> = { keys: [table], run: refs };

/** The sealed bytes of a draft's photo. `None` for any other photo. */
export const sealed = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly ct: Uint8Array }>`
    select ct from homework_draft_photo where hash = ${hash} limit 1
  `;

  return Option.map(Option.fromNullishOr(row), ({ ct }) => new Uint8Array(ct));
});

export const keep = Effect.fnUntraced(function* (draft: string, { ref, ct }: Photos.Sealed) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into homework_draft_photo (draft, hash, ref, ct)
    values (${draft}, ${ref.blob}, ${yield* Effect.orDie(encodeRef(ref))}, ${ct})
  `;
  yield* Reactivity.invalidate([table]);
});

/** Takes these photos out of the draft. */
export const forget = Effect.fnUntraced(function* (draft: string, hashes: ReadonlyArray<string>) {
  if (hashes.length === 0) return;
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    delete from homework_draft_photo where draft = ${draft} and ${sql.in("hash", hashes)}
  `;
  yield* Reactivity.invalidate([table]);
});

/**
 * `Sync.pull`: everything a device receives, read in one `REPEATABLE READ READ ONLY` snapshot, so
 * the last mutation id never leads the rows and a commit that wrote two spaces arrives whole
 * (ADR 0019). Pages end at version boundaries, and the last mutation id, the refusals and the ids
 * the server forgot come with the last page only.
 */
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { Compaction } from "./Compaction.ts";
import { Contract } from "./Contract.ts";
import { SealCommand } from "./SealCommand.ts";
import { SyncEpoch } from "./SyncEpoch.ts";

export * as Pull from "./Pull.ts";

export class Service extends Context.Service<
  Service,
  {
    /** Runs a pull for the connection's account. */
    readonly pull: (
      account: string,
      request: Protocol.PullRequest,
    ) => Effect.Effect<Protocol.PullResponse, typeof Protocol.PullError.Type>;
  }
>()("@stu/sync/server/Pull/Service") {}

interface Stored {
  readonly tbl: string;
  readonly id: string;
  readonly version: number;
  readonly data: string | null;
  readonly envelope: string | null;
  readonly ct: Uint8Array | null;
}

/**
 * How many of `rows`, ordered by version and fetched with one more than `limit`, fit on a page
 * without splitting a version. `complete` when every row fit.
 */
export const cut = (rows: ReadonlyArray<{ readonly version: number }>, limit: number) => {
  if (rows.length <= limit) return { take: rows.length, complete: true };
  const cutVersion = rows[limit]?.version;
  let take = limit;

  while (take > 0 && rows[take - 1]?.version === cutVersion) take--;

  return { take, complete: false };
};

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Json));

const decodeReason = Schema.decodeEffect(Schema.fromJsonString(Refusal.Reason));

// Runs once per row of a pull, so it carries no span.
const toOp = Effect.fnUntraced(function* (row: Stored) {
  const sealed = row.tbl === SealCommand.sealedTable;

  const live =
    sealed && row.ct !== null && row.envelope !== null
      ? Protocol.Sealed.make({ envelope: yield* decodeJson(row.envelope), ct: row.ct })
      : !sealed && row.data !== null
        ? Protocol.Readable.make({ data: yield* decodeJson(row.data) })
        : Protocol.Deleted.make({});

  return { tbl: row.tbl, id: row.id, version: row.version, row: live } satisfies Protocol.Op;
}, Effect.orDie);

/** Rows per page at most, whatever a request asks for. */
export const maxLimit = 1000;

/**
 * Where a reset below a space's floor stopped, and the floor it paged under, or `null` once it
 * reached the floor.
 */
interface Progress {
  readonly space: string;
  readonly at: { readonly version: number; readonly floor: number } | null;
}

export const make = Effect.fn("Pull.make")(function* (minimum: Contract.Minimum) {
  const sql = yield* SqlClient.SqlClient;
  const services = yield* Effect.context<SqlClient.SqlClient>();

  const rows = (space: string, after: number, reset: boolean, limit: number) =>
    sql<Stored>`
        select tbl, id, version::float8 as version, data::text as data,
          envelope::text as envelope, ct
        from sync_row
        where space_id = ${space} and version > ${after}
          and (${!reset} or data is not null or ct is not null)
        order by version, tbl, id
        limit ${limit}
      `;

  const versionRows = (space: string, version: number, reset: boolean) =>
    sql<Stored>`
        select tbl, id, version::float8 as version, data::text as data,
          envelope::text as envelope, ct
        from sync_row
        where space_id = ${space} and version = ${version}
          and (${!reset} or data is not null or ct is not null)
        order by tbl, id
      `;

  const snapshot = Effect.fnUntraced(function* (account: string, request: Protocol.PullRequest) {
    yield* sql`set transaction isolation level repeatable read, read only`;
    const syncEpoch = yield* SyncEpoch.current;

    const [client] = yield* sql<{ readonly account: string; readonly lastMutationId: number }>`
        select account_id as account, last_mutation_id::float8 as "lastMutationId"
        from sync_client where id = ${request.clientId}
      `;

    if (client !== undefined && client.account !== account) {
      return yield* Protocol.ClientUnknown.make();
    }

    const lastMutationId = client?.lastMutationId ?? 0;

    const listed = yield* sql<typeof Protocol.Space.Type & { readonly floor: number }>`
        select s.id, s.kind, m.role, s.version::float8 as version, s.key_epoch as "keyEpoch",
          s.floor::float8 as floor
        from space_member m join space s on s.id = m.space_id
        where m.account_id = ${account}
        order by s.id
      `;

    const cursors = new Map(request.cursors.map((cursor) => [cursor.space, cursor.version]));

    // A cursor or settled id the server never handed out means the database went back in time.
    const rewound =
      (request.syncEpoch !== null && request.syncEpoch !== syncEpoch) ||
      (client !== undefined && request.settledMutationId > lastMutationId) ||
      listed.some((space) => (cursors.get(space.id) ?? 0) > space.version);

    if (rewound) return yield* Protocol.EpochChanged.make({ syncEpoch, lastMutationId });

    // `Compaction` forgot the client, unseen for a year. Its device takes a new id for what it
    // hasn't settled, and keeps its cursors.
    if (client === undefined && request.settledMutationId > 0) {
      return yield* Protocol.ClientUnknown.make();
    }

    const spaces = listed.map(
      ({ id, kind, role, version, keyEpoch }): typeof Protocol.Space.Type => ({
        id,
        kind,
        role,
        version,
        keyEpoch,
      }),
    );

    // The resets this device is paging through, by space, at the cursor each one left. One the
    // floor rose under starts over, since the device may hold rows whose tombstones went since.
    const resetting = new Map(
      (yield* sql<{ readonly space: string; readonly version: number; readonly floor: number }>`
          select space_id as space, version::float8 as version, floor::float8 as floor
          from sync_reset where client_id = ${request.clientId}
        `).map((row) => [row.space, row]),
    );

    const readable = new Set(spaces.map((space) => space.id));
    const removed = [...cursors.keys()].filter((space) => !readable.has(space)).sort();
    const patches: Array<Protocol.Patch> = [];
    const progress: Array<Progress> = [];
    let remaining = Math.min(request.limit, maxLimit);
    let more = false;

    // Readable spaces, such as the school's and its courses', fill the first pages, and sealed ones
    // follow: a new device opens on the school's rows, and a notebook's are most of its first pull.
    // An older client would open on a notebook's first page and ask for what a later one holds.
    const order =
      request.contract.protocol >= Protocol.readableFirst
        ? [
            ...listed.filter((space) => space.keyEpoch === null),
            ...listed.filter((space) => space.keyEpoch !== null),
          ]
        : listed;

    for (const space of order) {
      const cursor = cursors.get(space.id);

      if (cursor === space.version) continue;

      if (remaining === 0) {
        more = true;
        break;
      }

      // Below the floor, a device may hold rows whose tombstones are gone, unless the cursor is
      // where its own reset of the space stopped.
      const stopped = resetting.get(space.id);

      const reset =
        cursor === undefined ||
        (cursor < space.floor && (stopped?.version !== cursor || stopped.floor !== space.floor));

      const fetched = yield* rows(space.id, reset ? 0 : (cursor ?? 0), reset, remaining + 1);
      const { take, complete } = cut(fetched, remaining);
      const first = fetched[0]?.version ?? 0;

      if (take === 0 && !complete && patches.length > 0) {
        more = true;
        break;
      }

      // One commit wrote more rows than a page holds, so this page is that commit alone.
      const page =
        take === 0 && !complete
          ? yield* versionRows(space.id, first, reset)
          : fetched.slice(0, take);

      const to = complete ? space.version : (page.at(-1)?.version ?? first);

      patches.push({
        space: space.id,
        reset,
        to,
        ops: yield* Effect.forEach(page, toOp, { concurrency: 1 }),
      });

      if (to < space.floor) {
        progress.push({ space: space.id, at: { version: to, floor: space.floor } });
      } else if (stopped !== undefined) progress.push({ space: space.id, at: null });

      remaining = Math.max(0, remaining - page.length);

      if (!complete) {
        more = true;
        break;
      }
    }

    const refused = more
      ? []
      : yield* sql<{ readonly mutationId: number; readonly reason: string }>`
            select mutation_id::float8 as "mutationId", reason::text as reason from command_log
            where client_id = ${request.clientId} and mutation_id > ${request.settledMutationId}
              and not applied
            order by mutation_id
          `;

    const refusals = yield* Effect.forEach(
      refused,
      ({ mutationId, reason }) =>
        Effect.map(Effect.orDie(decodeReason(reason)), (decoded) => ({
          mutationId,
          reason: decoded,
        })),
      { concurrency: 1 },
    );

    const response = {
      syncEpoch,
      spaces,
      patches,
      removed,
      lastMutationId: more ? null : lastMutationId,
      refusals,
      more,
    } satisfies Protocol.PullResponse;

    if (more) return { response, progress };

    // `Compaction` deletes a client's entries as a prefix, so every id below the oldest entry left,
    // or every id when none is left, has no record.
    const [oldest] = yield* sql<{ readonly mutationId: number | null }>`
        select min(mutation_id)::float8 as "mutationId" from command_log
        where client_id = ${request.clientId}
      `;

    const first = oldest?.mutationId ?? null;
    const through = first === null ? lastMutationId : first - 1;

    if (through <= request.settledMutationId) return { response, progress };
    const before = Compaction.forgottenBefore(yield* DateTime.now);

    return { response: { ...response, forgotten: { through, before } }, progress };
  });

  /**
   * Notes that the device was here today, and where each reset it pages through below a floor
   * stopped.
   */
  const record = Effect.fnUntraced(function* (
    account: string,
    request: Protocol.PullRequest,
    progress: ReadonlyArray<Progress>,
  ) {
    const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
    const client = request.clientId;

    yield* sql`
        update sync_client set seen_on = ${today}::date
        where id = ${client} and account_id = ${account} and seen_on <> ${today}::date
      `;

    for (const { space, at } of progress) {
      yield* at === null
        ? sql`delete from sync_reset where client_id = ${client} and space_id = ${space}`
        : sql`
            insert into sync_reset (client_id, space_id, account_id, version, floor)
            values (${client}, ${space}, ${account}, ${at.version}, ${at.floor})
            on conflict (client_id, space_id) do update
            set version = excluded.version, floor = excluded.floor
          `;
    }
  });

  const pull = Effect.fn("Pull.pull")(
    function* (account: string, request: Protocol.PullRequest) {
      yield* Contract.admit(request.contract, minimum);
      const { response, progress } = yield* sql.withTransaction(snapshot(account, request));

      yield* Contract.sendable(request.contract, minimum, [
        ...response.patches.flatMap((patch) => patch.ops.map((op) => op.row._tag)),
        ...response.refusals.map((refusal) => refusal.reason._tag),
      ]);

      // A page lost on the way leaves the device's cursor where it was, which continues the reset
      // only if it equals the recorded one; the server can't tell a lost page from an applied one.
      yield* record(account, request, progress);

      return response;
    },
    // A pull fails only when the database does. The device's connection drops the call and
    // pulls again.
    Effect.catchTags({ SqlError: Effect.die }),
    (effect, _account, request) => Contract.failSendable(effect, request.contract, minimum),
    Effect.provide(services),
  );

  return Service.of({ pull });
});

export const layer = (minimum: Contract.Minimum) => Layer.effect(Service, make(minimum));

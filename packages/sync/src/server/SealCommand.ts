/**
 * An encrypted table's command on the server, which can't read its rows. It checks what it can
 * see in the order of encryption.md section 4 (`Sync.NotMember`, `Sync.NotAllowed`, `Stale` for
 * the key epoch and each base, `Sync.BadEnvelope` for a format, the signatures, `Sync.TooLarge`,
 * `BlobsMissing` for a blob a row newly names) and stores what came.
 */
import { CryptoSuite, SealedRow, SpaceKey } from "@stu/e2ee";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Sync } from "../definition/Sync.ts";
import { Command } from "../protocol/Command.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { Blobs } from "./Blobs.ts";
import { Decision } from "./Decision.ts";
import { Ports } from "./Ports.ts";
import { SyncSchema } from "./SyncSchema.ts";

export * as SealCommand from "./SealCommand.ts";

/** The table of a sealed row, which only the device sees. */
export const sealedTable = "";

const encodeEnvelope = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(SealedRow.Envelope)),
);

const encodeBox = Schema.encodeEffect(Schema.fromJsonString(Schema.toCodecJson(SpaceKey.KeyBox)));

const encodeLink = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(SpaceKey.HistoryLink)),
);

/** A sealed row as the base check sees it. */
interface Stored {
  readonly version: number;
  readonly live: boolean;
  readonly writtenByClient: string | null;
  readonly writtenByMutation: number | null;
  /** The blobs its envelope lists, `null` for a row without a list or without content. */
  readonly blobs: ReadonlyArray<string> | null;
}

const matches = (base: Command.Base, stored: Stored | undefined, client: string) => {
  switch (base._tag) {
    case "AtVersion":
      return stored !== undefined && stored.live && stored.version === base.version;
    case "Absent":
      return stored === undefined || !stored.live;
    case "AfterMutation":
      return stored?.writtenByClient === client && stored.writtenByMutation === base.mutationId;
  }
};

const knownFormat = (item: { readonly format: number; readonly suite: number }, format: number) =>
  item.format === format && item.suite === CryptoSuite.id;

/**
 * What the Ed25519 signatures of boxes and links decide against the author's newest key record:
 * `NoKeyRecord` before the account has one, `KeysBehind` for an older generation or an own box
 * sealed to an older key, which a thief may hold, and `Sync.BadEnvelope` for a failed signature.
 */
const signatures = Effect.fn("SealCommand.signatures")(function* (
  account: string,
  command: Command.Seal,
) {
  const { boxes, links } = command;

  const decided = (decision: Decision.Decision) => Option.some(decision);

  if (boxes.length === 0 && links.length === 0) return Option.none<Decision.Decision>();
  const newest = yield* (yield* Ports.AccountKeys).newest(account);

  // A first write can race ahead of the device publishing its record, as can one after a restore.
  if (Option.isNone(newest)) return decided(Decision.NoKeyRecord());
  const { generation } = newest.value;

  const older =
    [...boxes, ...links].some((item) => item.authorGeneration !== generation) ||
    boxes.some((box) => box.recipient === account && box.recipientGeneration !== generation);

  if (older) return decided(Decision.KeysBehind({ generation }));

  for (const box of boxes) {
    if (!(yield* SpaceKey.verifyBox(box, newest.value))) {
      const forged = { space: box.space, id: Protocol.keyBoxId(box) };

      return decided(yield* Decision.refuse(Refusal.BadEnvelope.make(forged)));
    }
  }

  for (const link of links) {
    if (!(yield* SpaceKey.verifyLink(link, newest.value))) {
      const forged = { space: link.space, id: Protocol.historyLinkId(link) };

      return decided(yield* Decision.refuse(Refusal.BadEnvelope.make(forged)));
    }
  }

  return Option.none<Decision.Decision>();
});

/**
 * Whether `boxes`, the key boxes of `space`, open epoch `next` with one per member, and each of
 * `opening` is for that epoch. Otherwise the epoch is open already, or a member joined or left
 * since the device sealed them.
 */
export const opensNext = Effect.fn("SealCommand.opensNext")(function* (
  space: string,
  next: number,
  boxes: ReadonlyArray<SpaceKey.KeyBox>,
  opening: ReadonlyArray<{ readonly keyEpoch: number }>,
) {
  const sql = yield* SqlClient.SqlClient;

  const members = yield* sql<{ readonly account: string }>`
    select account_id as account from space_member where space_id = ${space}
    order by account_id
  `;

  const recipients = boxes.map((box) => box.recipient).sort();

  return (
    opening.every((item) => item.keyEpoch === next) &&
    recipients.join("\n") === members.map((member) => member.account).join("\n")
  );
});

/** The rows a command writes into a space. */
export interface Put {
  readonly space: string;
  readonly tbl: string;
  readonly id: string;
  readonly data: string | null;
  readonly envelope: string | null;
  readonly ct: Uint8Array | null;
}

/**
 * The blobs a write leaves its row with. An envelope without a list keeps the row's, because an app
 * from before blobs rewrites a row whose photos it can't see and keeps the field that names them.
 */
const listed = (write: Command.SealedWrite, before: ReadonlyArray<string>) =>
  write.ct === null ? [] : (write.envelope.blobs ?? before);

export const decide = Effect.fn("SealCommand.decide")(function* (
  account: string,
  client: string,
  command: Command.Seal,
) {
  const sql = yield* SqlClient.SqlClient;
  const definition = yield* SyncSchema.Service;
  const { writes, boxes, links } = command;

  const authored = [
    ...writes.map((write) => ({ space: write.space, author: write.envelope.author })),
    ...boxes,
    ...links,
  ];

  // The device sends an empty Seal to use up the id of a command whose replay failed there.
  if (authored.length === 0) return Decision.Applied({ spaces: [], accounts: [] });
  const foreign = authored.find((item) => item.author !== account);

  if (foreign !== undefined) {
    return yield* Decision.refuse(Refusal.NotMember.make({ space: foreign.space }));
  }

  // Nothing more is sealed under a root key a removed device may hold, until a device renews it.
  if (yield* (yield* Ports.AccountKeys).renewing(account)) return Decision.Retry();

  const spaces = [...new Set(authored.map((item) => item.space))].sort();
  const locked = yield* Decision.lock(account, spaces);
  const epochs = new Map<string, number>();

  for (const space of spaces) {
    const held = locked.get(space);

    if (held?.role === undefined || held.role === null) {
      return yield* Decision.refuse(Refusal.NotMember.make({ space }));
    }

    if (!Sync.maySeal(definition, held.role, held.kind.name)) {
      return yield* Decision.refuse(Refusal.NotAllowed.make({ space }));
    }
  }

  for (const space of spaces) {
    const current = locked.get(space)?.keyEpoch ?? null;
    const opening = [...boxes, ...links].filter((item) => item.space === space);

    if (opening.length === 0) {
      if (current !== null) epochs.set(space, current);
      continue;
    }

    const next = current === null ? 0 : current + 1;
    const ofSpace = boxes.filter((box) => box.space === space);

    if (!(yield* opensNext(space, next, ofSpace, opening))) return Decision.Stale();

    epochs.set(space, next);
  }

  /** The envelopes to store, each with its row's list, and the blobs that come and go with them. */
  const envelopes: Array<SealedRow.Envelope> = [];
  const added = new Set<string>();
  const removed = new Set<string>();

  for (const write of writes) {
    if (epochs.get(write.space) !== write.envelope.keyEpoch) return Decision.Stale();

    const [stored] = yield* sql<Stored>`
      select version::float8 as version, ct is not null as live,
        written_by_client as "writtenByClient", written_by_mutation::float8 as "writtenByMutation",
        case when ct is not null then envelope -> 'blobs' end as blobs
      from sync_row where space_id = ${write.space} and tbl = ${sealedTable} and id = ${write.id}
    `;

    if (!matches(write.base, stored, client)) return Decision.Stale();

    const before = stored?.blobs ?? [];
    const after = listed(write, before);

    envelopes.push(
      write.envelope.blobs === undefined && after.length > 0
        ? SealedRow.naming(write.envelope, after)
        : write.envelope,
    );

    for (const hash of after) if (!before.includes(hash)) added.add(hash);

    for (const hash of before) if (!after.includes(hash)) removed.add(hash);
  }

  // `Sync.Locked` checks a teacher's confirmation lock here, once confirmations exist.

  const unknown =
    writes.find((write) => !knownFormat(write.envelope, SealedRow.format)) ??
    boxes.flatMap((box) =>
      knownFormat(box, SpaceKey.format) ? [] : [{ space: box.space, id: Protocol.keyBoxId(box) }],
    )[0] ??
    links.flatMap((link) =>
      knownFormat(link, SpaceKey.format)
        ? []
        : [{ space: link.space, id: Protocol.historyLinkId(link) }],
    )[0];

  if (unknown !== undefined) {
    return yield* Decision.refuse(
      Refusal.BadEnvelope.make({ space: unknown.space, id: unknown.id }),
    );
  }

  const signed = yield* signatures(account, command);

  if (Option.isSome(signed)) return signed.value;

  const large = writes.find((write) => (write.ct?.length ?? 0) > Command.maxSealedBytes);

  if (large !== undefined) {
    return yield* Decision.refuse(Refusal.TooLarge.make({ space: large.space, id: large.id }));
  }

  yield* Blobs.lock([...added, ...removed]);

  const missing = yield* Blobs.missing(account, [...added]).pipe(
    Effect.asSome,
    Effect.catchTags({ "BlobStore.BucketUnavailable": () => Effect.succeedNone }),
  );

  // The bucket didn't answer, so nothing says the command is wrong.
  if (Option.isNone(missing)) return Decision.Retry();

  if (missing.value.length > 0) return Decision.BlobsMissing({ hashes: missing.value });

  const puts = [...(yield* boxPuts(boxes))];

  for (const link of links) {
    const data = yield* Effect.orDie(encodeLink(link));
    const id = Protocol.historyLinkId(link);
    const tbl = Protocol.historyLinkTable;
    puts.push({ space: link.space, tbl, id, data, envelope: null, ct: null });
  }

  for (const [write, stored] of Arr.zip(writes, envelopes)) {
    const { space, id, ct } = write;
    // A tombstone keeps only its id: the device needs nothing else to delete the row.
    const envelope = ct === null ? null : yield* Effect.orDie(encodeEnvelope(stored));
    puts.push({ space, tbl: sealedTable, id, data: null, envelope, ct });
  }

  const opened = (space: string) =>
    boxes.some((box) => box.space === space) ? (epochs.get(space) ?? null) : null;

  const advanced = yield* commit(
    spaces.map((space) => ({ space, opened: opened(space) })),
    puts,
    { client, mutationId: command.mutationId },
  );

  yield* Blobs.named([...added]);
  yield* Blobs.dropped([...removed], command.at);

  return Decision.Applied({ spaces: advanced, accounts: [] });
});

/** Key boxes as the rows they are stored as. */
export const boxPuts = Effect.fn("SealCommand.boxPuts")(function* (
  boxes: ReadonlyArray<SpaceKey.KeyBox>,
) {
  const puts: Array<Put> = [];

  for (const box of boxes) {
    const data = yield* Effect.orDie(encodeBox(box));
    const id = Protocol.keyBoxId(box);
    puts.push({ space: box.space, tbl: Protocol.keyBoxTable, id, data, envelope: null, ct: null });
  }

  return puts;
});

/**
 * Bumps each locked space's version, opening the key epoch `opened` names where it names one, and
 * writes `puts` at their space's new version, by `writer`, or by the server for `null`. Answers the
 * spaces' new versions.
 */
export const commit = Effect.fn("SealCommand.commit")(function* (
  spaces: ReadonlyArray<{ readonly space: string; readonly opened: number | null }>,
  puts: ReadonlyArray<Put>,
  writer: { readonly client: string; readonly mutationId: number } | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const advanced = [];

  for (const { space, opened } of spaces) {
    const [row] = yield* sql<{ readonly version: number }>`
      update space set version = version + 1, key_epoch = coalesce(${opened}::int, key_epoch)
      where id = ${space}
      returning version::float8 as version
    `;

    if (row === undefined) return yield* Effect.die(`The locked space ${space} disappeared`);
    advanced.push({ space, version: row.version });
  }

  const versions = new Map(advanced.map(({ space, version }) => [space, version]));
  const today = DateTime.formatIsoDateUtc(yield* DateTime.now);

  for (const put of puts) {
    const deletedOn = put.data === null && put.ct === null ? today : null;

    yield* sql`
      insert into sync_row (
        space_id, tbl, id, version, data, envelope, ct, written_by_client, written_by_mutation,
        deleted_on
      )
      values (
        ${put.space}, ${put.tbl}, ${put.id}, ${versions.get(put.space) ?? 0}, ${put.data}::jsonb,
        ${put.envelope}::jsonb, ${put.ct}, ${writer?.client ?? null}, ${writer?.mutationId ?? null},
        ${deletedOn}::date
      )
      on conflict (space_id, tbl, id) do update set
        version = excluded.version, data = excluded.data, envelope = excluded.envelope,
        ct = excluded.ct, written_by_client = excluded.written_by_client,
        written_by_mutation = excluded.written_by_mutation, deleted_on = excluded.deleted_on
    `;
  }

  return advanced;
});

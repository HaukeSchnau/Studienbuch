/**
 * The device's keys. The account's root key is the 32 bytes `DeviceSecrets` holds as `root-key`,
 * of the generation in `sync_meta.key_generation`, and the space keys the device opened from key
 * boxes live in `sync_space_key`. The engine opens and seals rows and boxes through it.
 */
import { AccountKey, CryptoSuite, E2ee, SealedRow, SpaceKey, Wrapper } from "@stu/e2ee";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SynchronizedRef from "effect/SynchronizedRef";
import { Protocol } from "../protocol/Protocol.ts";
import { CanonicalJson } from "../transaction/CanonicalJson.ts";
import { Ports } from "./Ports.ts";

export * as Keyring from "./Keyring.ts";

/** The account's keys of one generation, with the record they sign boxes and check them by. */
export interface Account {
  readonly keys: AccountKey.Keys;
  readonly record: AccountKey.Record;
}

/** The device's own seal of the account's newest root key, and the account's key records. */
export interface OwnSeal {
  readonly seal: Wrapper.Seal;
  readonly records: ReadonlyArray<AccountKey.Record>;
  /** The renewals the server still keeps, which the device keeps too (`keep`). */
  readonly kept: ReadonlyArray<KeptOperation>;
}

export interface Opened {
  readonly table: string;
  readonly json: string;
}

/** A sealed row of `space` as the server sends it. */
export interface Sealed {
  readonly space: string;
  readonly id: string;
  readonly envelope: Schema.Json;
  readonly ct: Uint8Array;
}

const decodeBox = Schema.decodeUnknownEffect(Schema.toCodecJson(SpaceKey.KeyBox));
const encodeBytes = Schema.encodeEffect(Schema.toCodecJson(Schema.Uint8Array));
const decodeEnvelope = Schema.decodeUnknownEffect(Schema.toCodecJson(SealedRow.Envelope));
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

const rootKeyLength = 32;

/**
 * The formats this build opens rows and boxes in, and keeps the boxes that delivered each key by.
 * A start under other ones opens what waited, and every box once.
 */
export const opens = `row ${SealedRow.format}, box ${SpaceKey.format}, suite ${CryptoSuite.id}, boxes kept`;

/** A box's signature as its row's JSON holds it, naming it among the boxes the server lists. */
export const signatureOf = (box: SpaceKey.KeyBox) =>
  Effect.orDie(encodeBytes(box.signature)).pipe(
    Effect.filterOrElse(Predicate.isString, () => Effect.die("Bytes encode as a string")),
  );

/**
 * The boxes the server lists that delivered the key of `sync_space_key as k`, for a query over it.
 * After a restore of the server, a box from before sits at version 0 from the moment the device
 * learns of it (`Rebase.forgetCursors`), and counts again only once the snapshot sends it.
 */
const listedBoxes = (sql: SqlClient.SqlClient) => sql`
  select delivered.signature from sync_key_box as delivered
  join base_row as box on box.space = delivered.space and box.tbl = ${Protocol.keyBoxTable}
    and box.data ->> '$.signature' = delivered.signature and box.version > 0
  where delivered.space = k.space and delivered.key_epoch = k.key_epoch and delivered.key = k.key
`;

/** The key of `space` at `epoch`, if the device opened it. */
export const spaceKey = Effect.fnUntraced(function* (space: string, epoch: number) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly key: Uint8Array }>`
    select key from sync_space_key where space = ${space} and key_epoch = ${epoch}
  `;

  return Option.map(Option.fromNullishOr(row), (each) => Redacted.make(new Uint8Array(each.key)));
});

const keyOf = (space: string, epoch: number) => JSON.stringify([space, epoch]);

/** Every key the device opened of `spaces`, by `keyOf` its space and epoch. */
const spaceKeys = Effect.fnUntraced(function* (spaces: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{
    readonly space: string;
    readonly key_epoch: number;
    readonly key: Uint8Array;
  }>`
    select space, key_epoch, key from sync_space_key where ${sql.in("space", spaces)}
  `;

  return new Map(
    rows.map((row) => [keyOf(row.space, row.key_epoch), Redacted.make(new Uint8Array(row.key))]),
  );
});

/**
 * Keeps the epoch keys the box with `signature` delivered, and that it delivered them. They replace
 * a key the device made itself, or another key an earlier box delivered for the same epoch, whose
 * boxes then say nothing about it.
 */
export const storeKeys = Effect.fnUntraced(function* (
  space: string,
  keys: ReadonlyArray<SpaceKey.EpochKey>,
  signature: string,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const { epoch, key } of keys) {
    const bytes = Redacted.value(key);

    yield* sql`
      insert into sync_space_key (space, key_epoch, key, made_here)
      values (${space}, ${epoch}, ${bytes}, 0)
      on conflict (space, key_epoch) do update set key = excluded.key, made_here = 0
    `;
    yield* sql`
      delete from sync_key_box where space = ${space} and key_epoch = ${epoch} and key <> ${bytes}
    `;
    yield* sql`
      insert into sync_key_box (space, key_epoch, signature, key)
      values (${space}, ${epoch}, ${signature}, ${bytes})
      on conflict (space, key_epoch, signature) do update set key = excluded.key
    `;
  }
});

/**
 * The key of `space` at `epoch` while the server lists a box that delivered it, as a space with a
 * listed epoch needs to seal. After a restore of the server, a key whose box it took back may share
 * its epoch with another key the server lists now, and a row sealed under it would open nowhere.
 */
export const currentKey = Effect.fnUntraced(function* (space: string, epoch: number) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly key: Uint8Array }>`
    select k.key from sync_space_key as k
    where k.space = ${space} and k.key_epoch = ${epoch} and exists (${listedBoxes(sql)})
  `;

  return Option.map(Option.fromNullishOr(row), (each) => Redacted.make(new Uint8Array(each.key)));
});

/** That the server lists `space` with a key epoch the device has no current key for (`currentKey`). */
const lacksKey = (sql: SqlClient.SqlClient) => sql`
  space.key_epoch is not null and not exists (
    select 1 from sync_space_key as k
    where k.space = space.id and k.key_epoch = space.key_epoch and exists (${listedBoxes(sql)})
  )
`;

/** Whether a space lacks its current key. */
export const keyMissing = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`select 1 from sync_space as space where ${lacksKey(sql)} limit 1`;

  return rows.length > 0;
});

/**
 * The spaces the server lists at an older key epoch than one it delivered a key for, as after a
 * restore took a renewal back.
 */
export const takenBack = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly space: string }>`
    select k.space from sync_space_key as k left join sync_space as s on s.id = k.space
    where k.made_here = 0 group by k.space
    having max(k.key_epoch) > coalesce(max(s.key_epoch), 0)
  `;

  return new Set(rows.map(({ space }) => space));
});

/** Whether a row that arrived stays closed in a space that lacks its current key. */
export const unopened = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql`
    select 1 from sync_sealed_row as sealed join sync_space as space on space.id = sealed.space
    where sealed.tbl is null and ${lacksKey(sql)} limit 1
  `;

  return rows.length > 0;
});

/**
 * Keeps the epoch-0 key the device made for a space nobody opened yet, before a command boxes it.
 * Once the server lists an epoch, only a box's key seals, and a box for that epoch replaces this
 * one: another device may have opened the epoch first.
 */
export const keepOwn = Effect.fnUntraced(function* (
  space: string,
  key: Redacted.Redacted<Uint8Array>,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space_key (space, key_epoch, key, made_here)
    values (${space}, 0, ${Redacted.value(key)}, 1)
    on conflict (space, key_epoch) do nothing
  `;
});

/**
 * Where a renewal's history in one space came from: the epoch the server listed and the signature
 * of the account's box at that epoch, which delivered the device's keys. A server that lists
 * another box there now holds other keys under those epochs, and the renewal's box would replace
 * them (M5.35).
 */
export interface Basis {
  readonly space: string;
  readonly epoch: number;
  readonly signature: string;
}

/** A renewal's boxes, one per sealed space, and each space's basis. */
export interface Renewal {
  readonly boxes: ReadonlyArray<SpaceKey.KeyBox>;
  readonly basis: ReadonlyArray<Basis>;
}

/**
 * Key boxes that open the next key epoch of every sealed space the device knows, for a renewal of
 * the account's root key to `next`: each holds a new key and every older current one, newest first,
 * so the new root key alone reads the whole history. `None` while a space lacks a current key.
 */
export const rekey = Effect.fnUntraced(function* (next: Account) {
  const sql = yield* SqlClient.SqlClient;

  const spaces = yield* sql<{ readonly id: string; readonly key_epoch: number }>`
    select id, key_epoch from sync_space where key_epoch is not null order by id
  `;

  const boxes: Array<SpaceKey.KeyBox> = [];
  const basis: Array<Basis> = [];

  for (const space of spaces) {
    const held = yield* sql<{
      readonly key_epoch: number;
      readonly key: Uint8Array;
      readonly signature: string | null;
    }>`
      select k.key_epoch, k.key, (${listedBoxes(sql)} limit 1) as signature
      from sync_space_key as k
      where k.space = ${space.id} and k.key_epoch <= ${space.key_epoch}
      order by k.key_epoch desc
    `;

    const current = held.flatMap(({ key_epoch, key, signature }) =>
      signature === null
        ? []
        : [{ epoch: key_epoch, key: Redacted.make(new Uint8Array(key)), signature }],
    );

    const [newest] = current;

    if (current.length !== space.key_epoch + 1 || newest === undefined) {
      return Option.none<Renewal>();
    }

    const fresh = { epoch: space.key_epoch + 1, key: yield* SpaceKey.generate };
    const older = current.map(({ epoch, key }) => ({ epoch, key }));

    // Our own keys, newest first, and a record the device just signed can't fail the box.
    boxes.push(
      yield* SpaceKey.box(space.id, [fresh, ...older], next.record, next.keys).pipe(Effect.orDie),
    );
    basis.push({ space: space.id, epoch: newest.epoch, signature: newest.signature });
  }

  return Option.some<Renewal>({ boxes, basis });
});

/**
 * Keeps the epoch keys of the boxes a renewal sealed, once the server took it, and lists the epochs
 * they opened, which the server lists now. No new row seals under an older key from then on, and
 * none under the new ones before a pull brings their boxes back.
 */
export const opened = Effect.fnUntraced(function* (
  boxes: ReadonlyArray<SpaceKey.KeyBox>,
  next: Account,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const box of boxes) {
    // A box the device just sealed with `next` opens with it.
    const keys = yield* SpaceKey.openBox(box, box.space, next.keys, next.record).pipe(Effect.orDie);
    yield* storeKeys(box.space, keys, yield* signatureOf(box));

    yield* sql`
      update sync_space set key_epoch = ${box.keyEpoch}
      where id = ${box.space} and key_epoch < ${box.keyEpoch}
    `;
  }
});

/** A renewal of the account's root key the server took, as the account's devices keep it. */
export interface KeptOperation {
  /** The generation of the root key it made. */
  readonly generation: number;
  /** What the server answered: the renewal as it took it, with its receipt. */
  readonly operation: Schema.Json;
}

/** How long a device keeps a renewal to send again: as long as the server keeps it. */
export const keepFor = Duration.days(35);

/**
 * Forgets the renewals the device kept longer than `keepFor`, those a rejoin's hold carries among
 * them (`Rejoin`): they name the sessions a removal ended.
 */
export const forgetExpired = Effect.fnUntraced(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  const expired = now - Duration.toMillis(keepFor);

  yield* sql`delete from sync_key_operation where kept_at < ${expired}`;
  yield* sql`
    update sync_rejoin set kept = (
      select coalesce(json_group_array(json(one.value)), '[]')
      from json_each(sync_rejoin.kept) as one where one.value ->> '$.keptAt' >= ${expired}
    )
    where exists (
      select 1 from json_each(sync_rejoin.kept) as one where one.value ->> '$.keptAt' < ${expired}
    )
  `;
});

/**
 * Keeps renewals the server took, and forgets the expired ones. One kept already stays with its
 * date: another one for its generation is of a chain this device isn't on.
 */
export const keep = Effect.fnUntraced(function* (
  operations: ReadonlyArray<KeptOperation>,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const { generation, operation } of operations) {
    const json = yield* CanonicalJson.encode(operation).pipe(Effect.fromResult, Effect.orDie);

    yield* sql`
      insert into sync_key_operation (generation, operation, kept_at)
      values (${generation}, ${json}, ${now})
      on conflict (generation) do nothing
    `;
  }

  yield* forgetExpired(now);
});

/** The kept renewals that made generations above `newest`, the server's newest, oldest first. */
export const toResend = Effect.fnUntraced(function* (newest: number) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly generation: number; readonly operation: string }>`
    select generation, operation from sync_key_operation where generation > ${newest}
    order by generation
  `;

  return yield* Effect.forEach(
    rows,
    ({ generation, operation }) =>
      Effect.map(Effect.orDie(decodeJson(operation)), (json): KeptOperation => ({
        generation,
        operation: json,
      })),
    { concurrency: 1 },
  );
});

export const make = Effect.fnUntraced(function* (actor: string) {
  const secrets = yield* Ports.DeviceSecrets;
  const pins = yield* Ports.KeyPin;
  const sql = yield* SqlClient.SqlClient;

  const [stored] = yield* sql<{ readonly key_generation: number }>`
    select key_generation from sync_meta where id = 1
  `;

  // The root key's generation, its keys, and the pin of the key this engine installed last: the
  // floor of the next install until the keychain's pin catches up. Deriving, unlocking and
  // forgetting each hold the lock, so a slow derive can't undo what came after it. The lock never
  // waits for the database, because a transaction may ask for the keys.
  const state = yield* SynchronizedRef.make({
    generation: stored?.key_generation ?? 0,
    account: Option.none<Account>(),
    installed: Option.none<AccountKey.Pin>(),
  });

  // A 32-byte key derives for any account id the server accepted, so a failure is a defect.
  const withRecord = Effect.fnUntraced(function* (keys: AccountKey.Keys) {
    return { keys, record: yield* AccountKey.record(keys, "first") } satisfies Account;
  }, Effect.orDie);

  const pinOf = (account: Account) => Effect.orDie(AccountKey.pinOf(account.record));
  // One pin write at a time, so an older one can't overwrite a newer one.
  const pinning = yield* Semaphore.make(1);

  /** Whether `keys` are the floor's, or `records` chain from the floor to their record. */
  const reaches = Effect.fnUntraced(function* (
    floor: AccountKey.Pin,
    pin: AccountKey.Pin,
    keys: AccountKey.Keys,
    records: ReadonlyArray<AccountKey.Record>,
  ) {
    if (keys.generation <= floor.generation) return AccountKey.samePin(floor, pin);
    const newest = yield* Effect.option(AccountKey.verifyFromPin(floor, records));

    return Option.exists(newest, (record) => AccountKey.matches(keys, record));
  });

  const derive = Effect.fnUntraced(function* (rootKey: Uint8Array, at: number) {
    return yield* withRecord(yield* AccountKey.derive(Redacted.make(rootKey), actor, at));
  }, Effect.orDie);

  // A keychain locked at one call can answer the next, so each read asks it again.
  const rootKey = Effect.suspend(() => secrets.get("root-key")).pipe(
    Effect.map(Option.filter((bytes) => bytes.length === rootKeyLength)),
    Effect.catchTags({
      "DeviceSecrets.SecretsUnavailable": () => Effect.succeed(Option.none<Uint8Array>()),
    }),
  );

  const load = Effect.fnUntraced(function* (generation: number) {
    const held = yield* rootKey;

    if (Option.isNone(held)) return Option.none<Account>();

    return Option.some(yield* derive(held.value, generation));
  });

  /** The account's keys, or `None` while the device holds no root key ("Notizbuch entsperren"). */
  const account = SynchronizedRef.modifyEffect(state, (current) =>
    Option.isSome(current.account)
      ? Effect.succeed([current.account, current] as const)
      : Effect.map(
          load(current.generation),
          (loaded) => [loaded, { ...current, account: loaded }] as const,
        ),
  );

  /**
   * The generation of `account`'s keys, without deriving them. Deriving computes two public keys on
   * the JavaScript thread, long enough to hold up the first screen, so the engine's start and its
   * pulls, which only compare generations, ask this instead.
   */
  const generation = SynchronizedRef.modifyEffect(state, (current) =>
    Option.isSome(current.account)
      ? Effect.succeed([Option.some(current.generation), current] as const)
      : Effect.map(rootKey, (held) => [Option.as(held, current.generation), current] as const),
  );

  /**
   * Keeps the keys of a root key the device just got, and answers whether it did. The floor is the
   * key this engine installed last, else the device's pin. Only its own keys, or keys whose record
   * `records` chain to from it, pass, so a server can't hand the device an older generation or a
   * fork (ADR 0026). Anything else is `Untrusted`.
   */
  const unlock = Effect.fnUntraced(function* (
    keys: AccountKey.Keys,
    records: ReadonlyArray<AccountKey.Record>,
  ) {
    if (keys.accountId !== actor) {
      return yield* Effect.die(`Keys of ${keys.accountId} can't unlock ${actor}'s device`);
    }

    const account = yield* withRecord(keys);
    const own = yield* pinOf(account);

    const installed = yield* SynchronizedRef.modifyEffect(
      state,
      Effect.fnUntraced(function* (current) {
        // A newer key the device picked up meanwhile stays: keys only ever move forward.
        if (current.generation > keys.generation) return [false, current] as const;
        const floor = Option.isSome(current.installed) ? current.installed : yield* pins.get;

        if (Option.isSome(floor) && !(yield* reaches(floor.value, own, keys, records))) {
          return yield* E2ee.Untrusted.make({ format: "accountKey", reason: "chain" });
        }

        yield* secrets.set("root-key", Redacted.value(keys.rootKey));

        const next = {
          generation: keys.generation,
          account: Option.some(account),
          installed: Option.some(own),
        };

        return [true, next] as const;
      }),
    );

    // Outside the lock, which never waits for the database, so a slower older write can't win.
    if (installed) {
      yield* sql`
        update sync_meta set key_generation = max(key_generation, ${keys.generation}) where id = 1
      `;
    }

    return installed;
  });

  /**
   * Pins the record of `keys` in the keychain, unless it holds a newer one. The caller runs it once
   * their generation is durable in `sync_meta`, and for keys installed before pins existed.
   */
  const pin = Effect.fnUntraced(function* (keys: AccountKey.Keys) {
    const own = yield* pinOf(yield* withRecord(keys));

    yield* pinning.withPermit(
      Effect.gen(function* () {
        const kept = yield* pins.get;

        if (Option.isNone(kept) || kept.value.generation < own.generation) yield* pins.set(own);
      }),
    );
  });

  /**
   * The keys of a renewed root key from the device's own seal, if the records chain from the
   * generation the device holds to the seal's and the seal opens with the device's seed.
   */
  const renewed = Effect.fnUntraced(function* (fetched: OwnSeal) {
    const own = yield* account;

    const seed = yield* secrets
      .get("device-seed")
      .pipe(Effect.catchTags({ "DeviceSecrets.SecretsUnavailable": () => Effect.succeedNone }));

    if (Option.isNone(own) || Option.isNone(seed)) return Option.none<AccountKey.Keys>();

    const refused = (reason: string) =>
      Effect.as(Effect.logWarning("The device's own seal doesn't open", { reason }), Option.none());

    return yield* Wrapper.renewed(
      Redacted.make(seed.value),
      fetched.seal.wrapperId,
      own.value.record,
      fetched.seal,
      fetched.records,
    ).pipe(
      Effect.asSome,
      Effect.catchTags({
        "E2ee.Malformed": (error) => refused(error._tag),
        "E2ee.Unsupported": (error) => refused(error._tag),
        "E2ee.Untrusted": (error) => refused(error._tag),
        "E2ee.WrongSecret": (error) => refused(error._tag),
      }),
    );
  });

  /** Forgets the derived keys, after a wipe removed the root key. */
  const forget = SynchronizedRef.update(state, (current) => ({
    ...current,
    account: Option.none(),
  }));

  /**
   * The keys in a box of `space`, if it is for this account and signed by it. M1's notebooks have
   * one member, so a box from another author waits until key records of other accounts arrive.
   */
  const openBox = Effect.fnUntraced(function* (space: string, data: Schema.Json) {
    const none: ReadonlyArray<SpaceKey.EpochKey> = [];
    const box = yield* Effect.option(decodeBox(data));
    const own = yield* account;

    if (Option.isNone(box) || Option.isNone(own) || box.value.recipient !== actor) return none;

    if (box.value.author !== actor) return none;

    return yield* SpaceKey.openBox(box.value, space, own.value.keys, own.value.record).pipe(
      Effect.catchTags({
        "E2ee.Malformed": () => Effect.succeed(none),
        "E2ee.Unsupported": () => Effect.succeed(none),
        "E2ee.Untrusted": () => Effect.succeed(none),
        "E2ee.WrongSecret": () => Effect.succeed(none),
      }),
    );
  });

  /** Opens one sealed row with the keys of its space, or `None` to park it. */
  const openWith = Effect.fnUntraced(function* (
    keys: ReadonlyMap<string, Redacted.Redacted<Uint8Array>>,
    { space, id, envelope, ct }: Sealed,
  ) {
    const decoded = yield* Effect.option(decodeEnvelope(envelope));

    if (Option.isNone(decoded)) return Option.none<Opened>();
    const key = keys.get(keyOf(space, decoded.value.keyEpoch));

    if (key === undefined) return Option.none<Opened>();

    return yield* SealedRow.open({ space, id }, decoded.value, ct, key).pipe(
      Effect.asSome,
      Effect.catchTags({
        "E2ee.Unsupported": () => Effect.succeedNone,
        "E2ee.WrongSecret": () =>
          Effect.as(Effect.logWarning("A sealed row doesn't open", { space, id }), Option.none()),
        "E2ee.Malformed": () =>
          Effect.as(Effect.logWarning("A sealed row is malformed", { space, id }), Option.none()),
      }),
    );
  });

  /**
   * Opens sealed rows, in their order, each to `None` to park it: its key is missing, its format or
   * suite is newer than this build, or it doesn't open. Reads the keys of their spaces once.
   */
  const openRows = Effect.fnUntraced(function* (rows: ReadonlyArray<Sealed>) {
    const keys = yield* spaceKeys([...new Set(rows.map((row) => row.space))]);

    return yield* Effect.forEach(rows, (row) => openWith(keys, row), { concurrency: 1 });
  });

  return { account, generation, unlock, pin, renewed, forget, openBox, openRows };
});

export type Keyring = Effect.Success<ReturnType<typeof make>>;

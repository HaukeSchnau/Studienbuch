/**
 * The device's keys. The account's root key is the 32 bytes `DeviceSecrets` holds as `root-key`,
 * of the generation in `sync_meta.key_generation`, and the space keys the device opened from key
 * boxes live in `sync_space_key`. The engine opens and seals rows and boxes through it.
 */
import { AccountKey, CryptoSuite, E2ee, SealedRow, SpaceKey, Wrapper } from "@stu/e2ee";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SynchronizedRef from "effect/SynchronizedRef";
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
}

export interface Opened {
  readonly table: string;
  readonly json: string;
}

const decodeBox = Schema.decodeUnknownEffect(Schema.toCodecJson(SpaceKey.KeyBox));
const decodeEnvelope = Schema.decodeUnknownEffect(Schema.toCodecJson(SealedRow.Envelope));

const rootKeyLength = 32;

/** The formats this build opens rows and boxes in. A start under other ones opens what waited. */
export const opens = `row ${SealedRow.format}, box ${SpaceKey.format}, suite ${CryptoSuite.id}`;

/** The key of `space` at `epoch`, if the device opened it. */
export const spaceKey = Effect.fnUntraced(function* (space: string, epoch: number) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly key: Uint8Array }>`
    select key from sync_space_key where space = ${space} and key_epoch = ${epoch}
  `;

  return Option.map(Option.fromNullishOr(row), (each) => Redacted.make(new Uint8Array(each.key)));
});

/** Keeps epoch keys a box delivered. They replace a key the device made itself. */
export const storeKeys = Effect.fnUntraced(function* (
  space: string,
  keys: ReadonlyArray<SpaceKey.EpochKey>,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const { epoch, key } of keys) {
    yield* sql`
      insert into sync_space_key (space, key_epoch, key, made_here)
      values (${space}, ${epoch}, ${Redacted.value(key)}, 0)
      on conflict (space, key_epoch) do update set key = excluded.key, made_here = 0
    `;
  }
});

/** The key of `space` at `epoch` that a box delivered, as a space with a listed epoch needs. */
export const confirmedKey = Effect.fnUntraced(function* (space: string, epoch: number) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly key: Uint8Array }>`
    select key from sync_space_key
    where space = ${space} and key_epoch = ${epoch} and made_here = 0
  `;

  return Option.map(Option.fromNullishOr(row), (each) => Redacted.make(new Uint8Array(each.key)));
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
 * Key boxes that open the next key epoch of every sealed space the device knows, for a renewal of
 * the account's root key to `next`: each holds a new key and every older one, newest first, so a
 * device that recovers only the new root key reads the whole history. `None` while a space's keys
 * from epoch 0 up to its current one aren't all here, as before its boxes arrived.
 */
export const rekey = Effect.fnUntraced(function* (next: Account) {
  const sql = yield* SqlClient.SqlClient;

  const spaces = yield* sql<{ readonly id: string; readonly key_epoch: number }>`
    select id, key_epoch from sync_space where key_epoch is not null order by id
  `;

  const boxes: Array<SpaceKey.KeyBox> = [];

  for (const space of spaces) {
    const held = yield* sql<{ readonly key_epoch: number; readonly key: Uint8Array }>`
      select key_epoch, key from sync_space_key
      where space = ${space.id} and made_here = 0 and key_epoch <= ${space.key_epoch}
      order by key_epoch desc
    `;

    if (held.length !== space.key_epoch + 1) return Option.none<ReadonlyArray<SpaceKey.KeyBox>>();

    const older = held.map(({ key_epoch, key }) => ({
      epoch: key_epoch,
      key: Redacted.make(new Uint8Array(key)),
    }));

    const fresh = { epoch: space.key_epoch + 1, key: yield* SpaceKey.generate };

    // Our own keys, newest first, and a record the device just signed can't fail the box.
    boxes.push(
      yield* SpaceKey.box(space.id, [fresh, ...older], next.record, next.keys).pipe(Effect.orDie),
    );
  }

  return Option.some<ReadonlyArray<SpaceKey.KeyBox>>(boxes);
});

/**
 * Keeps the epoch keys of the boxes a renewal sealed, once the server took it, and lists the epochs
 * they opened, which the server lists now. No new row seals under an older key from then on, even
 * while the server keeps the boxes back.
 */
export const opened = Effect.fnUntraced(function* (
  boxes: ReadonlyArray<SpaceKey.KeyBox>,
  next: Account,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const box of boxes) {
    // A box the device just sealed with `next` opens with it.
    const keys = yield* SpaceKey.openBox(box, box.space, next.keys, next.record).pipe(Effect.orDie);
    yield* storeKeys(box.space, keys);

    yield* sql`
      update sync_space set key_epoch = ${box.keyEpoch}
      where id = ${box.space} and key_epoch < ${box.keyEpoch}
    `;
  }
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

  const load = Effect.fnUntraced(function* (generation: number) {
    const rootKey = yield* secrets
      .get("root-key")
      .pipe(Effect.catchTags({ "DeviceSecrets.SecretsUnavailable": () => Effect.succeedNone }));

    if (Option.isNone(rootKey) || rootKey.value.length !== rootKeyLength) {
      return Option.none<Account>();
    }

    return Option.some(yield* derive(rootKey.value, generation));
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

  /**
   * Opens a sealed row, or `None` to park it: its key is missing, its format or suite is newer
   * than this build, or it doesn't open.
   */
  const openRow = Effect.fnUntraced(function* (
    space: string,
    id: string,
    envelope: Schema.Json,
    ct: Uint8Array,
  ) {
    const decoded = yield* Effect.option(decodeEnvelope(envelope));

    if (Option.isNone(decoded)) return Option.none<Opened>();
    const key = yield* spaceKey(space, decoded.value.keyEpoch);

    if (Option.isNone(key)) return Option.none<Opened>();

    return yield* SealedRow.open({ space, id }, decoded.value, ct, key.value).pipe(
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

  return { account, unlock, pin, renewed, forget, openBox, openRow };
});

export type Keyring = Effect.Success<ReturnType<typeof make>>;

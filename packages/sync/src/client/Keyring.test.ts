import { assert, describe, it } from "@effect/vitest";
import { AccountKey, SpaceKey } from "@stu/e2ee";
import { TestCrypto } from "@stu/e2ee/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { Devices } from "./fixture/Devices.ts";
import { Keyring } from "./Keyring.ts";
import { Ports } from "./Ports.ts";

const services = Layer.mergeAll(
  Devices.secrets,
  Devices.database("sqlite-node"),
  TestCrypto.layer("keyring"),
);

// A first device keeps its new root key as `pending-key` until the server took it. The engine
// must not seal with it before then, nor after the server refused it for another chain.
it.effect("the keyring opens with the root key only, never with a pending one", () =>
  Effect.gen(function* () {
    const secrets = yield* Ports.DeviceSecrets;
    yield* secrets.set("pending-key", new Uint8Array([...Devices.rootKey, ...Devices.rootKey]));
    const pending = yield* (yield* Keyring.make(Devices.actor)).account;
    yield* secrets.set("root-key", Devices.rootKey);
    const unlocked = yield* (yield* Keyring.make(Devices.actor)).account;

    assert.isTrue(Option.isNone(pending));
    assert.isTrue(Option.exists(unlocked, ({ keys, record }) => AccountKey.matches(keys, record)));
  }).pipe(Effect.provide(services)),
);

/** Lists a key box of `nb-lena` by its row id and signature, at `version`, as a pull leaves it. */
const listBox = (id: string, signature: string, version: number) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      insert into base_row (space, tbl, id, version, data)
      values ('nb-lena', '_key', ${id}, ${version}, json_object('signature', ${signature}))
      on conflict (space, tbl, id) do update set version = excluded.version, data = excluded.data
    `,
  );

const epochKey = (epoch: number, fill: number) => ({
  epoch,
  key: Redacted.make(new Uint8Array(32).fill(fill)),
});

const firstByte = (key: Option.Option<Redacted.Redacted<Uint8Array>>) =>
  Option.map(key, (each) => Redacted.value(each)[0]);

// A renewal opens the next key epoch of every sealed space in the same commit, and a device that
// recovers only the new root key must read the history from that box.
it.effect(
  "a renewal's boxes open each sealed space's next epoch with every older key, once all are current",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const keys = yield* AccountKey.derive(
        Redacted.make(new Uint8Array(32).fill(5)),
        Devices.actor,
        1,
      );

      const next = { keys, record: yield* AccountKey.record(keys, "first") };

      yield* sql`
        insert into sync_space (id, kind, role, version, key_epoch)
        values ('nb-lena', 'notebook', 'owner', 3, 1), ('igs', 'school', 'reader', 3, null)
      `;
      yield* Keyring.storeKeys("nb-lena", [epochKey(0, 1)], "box-0");
      yield* listBox("0:lena", "box-0", 1);

      const missing = yield* Keyring.rekey(next);

      // The box of epoch 1 carries epoch 0 too, and the server lists only it from here on.
      yield* Keyring.storeKeys("nb-lena", [epochKey(1, 2), epochKey(0, 1)], "box-1");
      const unlisted = yield* Keyring.rekey(next);
      yield* listBox("1:lena", "box-1", 2);

      const renewal = yield* Keyring.rekey(next);
      const boxes = Option.match(renewal, { onNone: () => [], onSome: (each) => each.boxes });

      const opened = yield* Effect.forEach(
        boxes,
        (box) => SpaceKey.openBox(box, box.space, keys, next.record),
        { concurrency: 1 },
      );

      const actual = {
        missing: Option.isNone(missing),
        unlisted: Option.isNone(unlisted),
        spaces: boxes.map((box) => `${box.space} ${box.keyEpoch}`),
        epochs: opened.map((epochKeys) => epochKeys.map(({ epoch }) => epoch)),
        older: opened.map((epochKeys) =>
          epochKeys.slice(1).map(({ key }) => [...Redacted.value(key)][0]),
        ),
        basis: Option.map(renewal, (each) => each.basis),
      };

      const expected: typeof actual = {
        missing: true,
        unlisted: true,
        spaces: ["nb-lena 2"],
        epochs: [[2, 1, 0]],
        older: [[2, 1]],
        basis: Option.some([{ space: "nb-lena", epoch: 1, signature: "box-1" }]),
      };

      assert.deepStrictEqual(actual, expected);
    }).pipe(Effect.provide(services)),
);

// After a restore of the server, a key whose box it took back may share its epoch with another key
// it lists now (M5.35 seed 38). Only the key of a listed box seals.
it.effect("a key is current only while the server lists, past a snapshot, a box that gave it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const current = Effect.map(Keyring.currentKey("nb-lena", 1), firstByte);

    yield* sql`
      insert into sync_space (id, kind, role, version, key_epoch)
      values ('nb-lena', 'notebook', 'owner', 3, 1)
    `;
    yield* Keyring.storeKeys("nb-lena", [epochKey(1, 7)], "lost");
    yield* listBox("1:lena", "lost", 3);
    const listed = yield* current;

    // A restore's snapshot begins: the box sits at version 0 until the snapshot sends it again.
    yield* sql`update base_row set version = 0 where space = 'nb-lena'`;
    const midSnapshot = yield* current;

    // The restored server never had it, and lists another box under the same id.
    yield* listBox("1:lena", "other", 4);
    const replaced = yield* current;

    // A server that lists the box again makes the key current again.
    yield* listBox("1:lena", "lost", 5);
    const relisted = yield* current;

    // A box that gives another key for the epoch replaces it: the old box says nothing about it.
    yield* Keyring.storeKeys("nb-lena", [epochKey(1, 8)], "other");
    const otherKey = yield* current;
    yield* listBox("1:lena", "other", 6);

    assert.deepStrictEqual(
      {
        listed,
        midSnapshot,
        replaced,
        relisted,
        otherKey,
        theirs: yield* current,
        missing: yield* Keyring.keyMissing,
        held: firstByte(yield* Keyring.spaceKey("nb-lena", 1)),
      },
      {
        listed: Option.some(7),
        midSnapshot: Option.none(),
        replaced: Option.none(),
        relisted: Option.some(7),
        otherKey: Option.none(),
        theirs: Option.some(8),
        missing: false,
        held: Option.some(8),
      },
    );
  }).pipe(Effect.provide(services)),
);

// After a restore took a renewal back, the device that renewed may have to send it again.
it.effect(
  "kept renewals go out again oldest first, past the server's generation, for 35 days",
  () =>
    Effect.gen(function* () {
      const operation = (generation: number) => ({ generation, operation: { generation } });
      const day = 86_400_000;

      yield* Keyring.keep([operation(2), operation(1)], 0);
      yield* Keyring.keep([operation(3)], 20 * day);
      const all = yield* Keyring.toResend(0);
      const pastOne = yield* Keyring.toResend(1);
      yield* Keyring.keep([operation(1)], 36 * day);
      // The server's renewal of another chain, after a restore and a fork.
      yield* Keyring.keep([{ generation: 3, operation: { fork: true } }], 36 * day);
      const still = (yield* Keyring.toResend(2)).map((each) => each.operation);
      const later = (yield* Keyring.toResend(0)).map((each) => each.generation);

      // A device that keeps no further renewal forgets the ones it has all the same.
      yield* Keyring.forgetExpired(56 * day);

      assert.deepStrictEqual(
        {
          all: all.map((each) => each.generation),
          pastOne: pastOne.map((each) => each.operation),
          later,
          still,
          last: (yield* Keyring.toResend(0)).map((each) => each.generation),
        },
        {
          all: [1, 2, 3],
          pastOne: [{ generation: 2 }, { generation: 3 }],
          later: [3],
          still: [{ generation: 3 }],
          last: [],
        },
      );
    }).pipe(Effect.provide(services)),
);

/**
 * A keychain holding the account's root key, whose first read of it after `arm` waits for
 * `release` with the key it read, and completes `reached` when it starts waiting: a start that
 * reads the key just before something replaces or removes it.
 */
const slowKeychain = Effect.gen(function* () {
  const stored = new Map<Ports.SecretName, Uint8Array>([["root-key", Devices.rootKey]]);
  const reached = yield* Deferred.make<void>();
  const released = yield* Deferred.make<void>();
  let armed = false;

  const secrets = Ports.DeviceSecrets.of({
    get: (name) =>
      Effect.suspend(() => {
        const read = Option.fromNullishOr(stored.get(name));

        if (!armed || name !== "root-key") return Effect.succeed(read);
        armed = false;

        return Deferred.succeed(reached, undefined).pipe(
          Effect.andThen(Deferred.await(released)),
          Effect.as(read),
        );
      }),
    set: (name, value) => Effect.sync(() => void stored.set(name, value)),
    remove: (name) => Effect.sync(() => void stored.delete(name)),
  });

  const keyring = yield* Effect.provideService(
    Keyring.make(Devices.actor),
    Ports.DeviceSecrets,
    secrets,
  );

  /**
   * Starts deriving the account's keys and holds the start after its read of the root key, runs
   * `meanwhile` until it ends or waits for the keyring, then lets the start go on.
   */
  const race = <E, R>(meanwhile: Effect.Effect<void, E, R>) =>
    Effect.gen(function* () {
      armed = true;
      const start = yield* Effect.forkChild(keyring.account);
      yield* Deferred.await(reached);
      const other = yield* Effect.forkChild(Effect.andThen(Effect.sleep("1 second"), meanwhile));
      yield* TestClock.adjust("1 second");
      yield* Deferred.succeed(released, undefined);
      yield* Fiber.join(start);
      yield* Fiber.join(other);
    });

  return { secrets, keyring, race };
});

// A server that kept generation 0's root key from a lost phone forks the chain after the honest
// renewal to generation 1 (recovery-freshness, ADR 0026). The engine installs from its own seal
// and from a recovery the app checked, so the install itself must hold the device's floor.
describe("the floor every install passes through", () => {
  const chain = Effect.gen(function* () {
    const key = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));
    const keys0 = yield* AccountKey.derive(key(10), Devices.actor, 0);
    const record0 = yield* AccountKey.record(keys0, "first");
    const previous = { keys: keys0, record: record0 };
    const keys1 = yield* AccountKey.derive(key(11), Devices.actor, 1);
    const fork1 = yield* AccountKey.derive(key(66), Devices.actor, 1);

    return {
      keys0,
      record0,
      keys1,
      record1: yield* AccountKey.record(keys1, previous),
      fork1,
      forkRecord1: yield* AccountKey.record(fork1, previous),
    };
  });

  const held = (keyring: Keyring.Keyring) =>
    Effect.map(
      keyring.account,
      Option.map((each) => [...Redacted.value(each.keys.rootKey)][0]),
    );

  it.effect(
    "a recovery checked against the old pin can't replace the renewal the engine kept",
    () =>
      Effect.gen(function* () {
        const { keys0, record0, keys1, record1, fork1, forkRecord1 } = yield* chain;
        const keyring = yield* Keyring.make(Devices.actor);
        yield* keyring.unlock(keys0, [record0]);
        yield* keyring.pin(keys0);

        // The engine's own seal brings generation 1, after a recovery passed `Wrapper.recover`
        // against the pin at generation 0 and before it reaches the install.
        yield* keyring.unlock(keys1, [record0, record1]);
        const fork = yield* Effect.flip(keyring.unlock(fork1, [record0, forkRecord1]));

        assert.deepStrictEqual(
          { refused: fork._tag, held: yield* held(keyring) },
          { refused: "E2ee.Untrusted", held: Option.some(11) },
        );
      }).pipe(Effect.provide(services)),
  );

  it.effect("the pin outlives a wipe, so a new engine refuses a fork or an older generation", () =>
    Effect.gen(function* () {
      const { keys0, record0, keys1, record1, fork1, forkRecord1 } = yield* chain;
      const before = yield* Keyring.make(Devices.actor);
      yield* before.unlock(keys1, [record0, record1]);
      yield* before.pin(keys1);
      yield* (yield* Ports.DeviceSecrets).remove("root-key");
      yield* before.forget;
      // The removal signs the account out, which deletes its database with the generation.
      yield* (yield* SqlClient.SqlClient)`update sync_meta set key_generation = 0 where id = 1`;

      const after = yield* Keyring.make(Devices.actor);

      const refused = [
        yield* Effect.flip(after.unlock(fork1, [record0, forkRecord1])),
        yield* Effect.flip(after.unlock(keys0, [record0])),
      ].map((error) => error._tag);

      yield* after.unlock(keys1, [record0, record1]);

      assert.deepStrictEqual(
        { refused, held: yield* held(after) },
        { refused: ["E2ee.Untrusted", "E2ee.Untrusted"], held: Option.some(11) },
      );
    }).pipe(Effect.provide(services)),
  );
});

describe("a start that derives the keys while they change", () => {
  it.effect("can't bring back the keys of an account the wipe removed", () =>
    Effect.gen(function* () {
      const { secrets, keyring, race } = yield* slowKeychain;

      yield* race(Effect.andThen(secrets.remove("root-key"), keyring.forget));

      assert.isTrue(Option.isNone(yield* keyring.account));
    }).pipe(Effect.provide(services)),
  );

  // The engine's own seal and a reconcile can each install a key; an older one must not win.
  it.effect("an unlock with an older generation keeps the newer key", () =>
    Effect.gen(function* () {
      const { secrets, keyring } = yield* slowKeychain;
      const key = (fill: number) => Redacted.make(new Uint8Array(32).fill(fill));
      const newer = yield* AccountKey.derive(key(7), Devices.actor, 2);
      yield* keyring.unlock(newer, []);
      yield* keyring.unlock(yield* AccountKey.derive(key(6), Devices.actor, 1), []);

      assert.deepStrictEqual(
        {
          held: Option.map(yield* keyring.account, (each) => each.keys.generation),
          keychain: Option.map(yield* secrets.get("root-key"), (bytes) => bytes[0]),
        },
        { held: Option.some(2), keychain: Option.some(7) },
      );
    }).pipe(Effect.provide(services)),
  );

  it.effect("doesn't replace the newer keys an unlock kept", () =>
    Effect.gen(function* () {
      const { keyring, race } = yield* slowKeychain;
      const renewed = new Uint8Array(32).fill(7);
      const keys = yield* AccountKey.derive(Redacted.make(renewed), Devices.actor, 1);

      yield* race(keyring.unlock(keys, []));
      const account = yield* keyring.account;

      assert.deepStrictEqual(
        Option.map(account, (each) => [
          each.keys.generation,
          [...Redacted.value(each.keys.rootKey)],
        ]),
        Option.some([1, [...renewed]]),
      );
    }).pipe(Effect.provide(services)),
  );
});

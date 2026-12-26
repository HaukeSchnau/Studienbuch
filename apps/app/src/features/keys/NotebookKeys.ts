import { Keys } from "@stu/api/Keys";
import {
  AccountKey,
  CryptoSuite,
  type E2ee,
  RecoveryCode,
  type SpaceKey,
  Wrapper,
} from "@stu/e2ee";
import { Ids } from "@stu/sync";
import { Ports, SyncClient } from "@stu/sync/client";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import type * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ServerCall } from "../../infra/api/ServerCall.ts";
import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { Device } from "../../infra/device/Device.ts";
import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { KeptRenewals } from "../../infra/runtime/KeptRenewals.ts";
import type { AuthApi } from "../../infra/auth/AuthApi.ts";
import { WaysIn } from "../ways-in/WaysIn.ts";
import { KeyServer } from "./KeyServer.ts";

// The notebook's root key on this device (recovery.md, sections 1 and 2). A recovered key counts
// only after `Wrapper.recover` checked the anchor, every chain link and the newest endorsement. A
// key straight from the server (`Demo.rootKey`) counts only for an account the user signed in to
// as a persona (ADR 0027), so the server can't plant a key on any other.

export * as NotebookKeys from "./NotebookKeys.ts";

type Basis = ReadonlyArray<Keys.Basis>;

/** Where a root key goes once the device trusts it: the engine's keyring, which then opens what waited. */
export class Keyring extends Context.Service<
  Keyring,
  {
    /**
     * Keeps `keys`, if their record is the device's pin or `records` chain from the pin to it
     * (`SyncClient.unlock`), and fails `Untrusted` otherwise.
     */
    readonly unlock: (
      keys: AccountKey.Keys,
      records: ReadonlyArray<AccountKey.Record>,
    ) => Effect.Effect<void, Ports.SecretsUnavailable | E2ee.Untrusted>;
    /**
     * The keys of the root key the device holds at `generation`, which the engine derives once and
     * keeps (`SyncClient.accountKeys`), or `None` while it holds none or keeps another generation.
     */
    readonly held: (generation: number) => Effect.Effect<Option.Option<AccountKey.Keys>>;
    /**
     * Unlocks with the renewed root key in the device's own seal, if it reaches `generation`
     * (`SyncClient.renewTo`), and answers whether it did.
     */
    readonly renewTo: (generation: number) => Effect.Effect<boolean>;
    /**
     * After a round with the server, the key boxes that open the next key epoch of every sealed
     * space for a renewal to `keys`, and the box each history came from (`SyncClient.renewal`), or
     * `None` while older keys are missing. Fails `offline` when the round broke off and the keys
     * may only be on their way.
     */
    readonly rekey: (
      keys: AccountKey.Keys,
      record: AccountKey.Record,
    ) => Effect.Effect<
      Option.Option<Pick<Keys.Rotation, "boxes"> & { readonly basis: Basis }>,
      Problem
    >;
    /** Keeps a renewal the server took, to send again once a restore took it back (`SyncClient.keep`). */
    readonly keep: (renewal: Keys.Kept) => Effect.Effect<void>;
    /** Keeps the renewals the server still has (`SyncClient.keepServed`). */
    readonly keepServed: Effect.Effect<void>;
    /** The kept renewals past `newest`, the server's newest generation, oldest first. */
    readonly toResend: (newest: number) => Effect.Effect<ReadonlyArray<Keys.Kept>>;
    /** Keeps the notebook keys a renewal the server took opened (`SyncClient.opened`). */
    readonly opened: (
      boxes: ReadonlyArray<SpaceKey.KeyBox>,
      keys: AccountKey.Keys,
      record: AccountKey.Record,
    ) => Effect.Effect<void>;
  }
>()("@stu/app/features/keys/NotebookKeys/Keyring") {}

export const keyring = Layer.effect(Keyring)(
  Effect.map(SyncClient.Service, (sync) =>
    Keyring.of({
      unlock: (keys, records) =>
        sync.unlock(keys, records).pipe(Effect.catchTags({ SqlError: Effect.die })),
      held: sync.accountKeys,
      renewTo: (generation) =>
        sync.renewTo(generation).pipe(Effect.catchTags({ SqlError: Effect.die })),
      rekey: (keys, record) =>
        Effect.andThen(sync.refresh, sync.renewal(keys, record)).pipe(
          Effect.tap((made) =>
            Option.isSome(made)
              ? Effect.void
              : Effect.flatMap(sync.arrived, (all) =>
                  all ? Effect.void : Effect.fail(problem("offline")),
                ),
          ),
          Effect.map(
            Option.map(({ boxes, basis }) => ({
              boxes,
              basis: basis.map((each) => Keys.Basis.make(each)),
            })),
          ),
          Effect.catchTags({ SqlError: Effect.die }),
        ),
      keep: (renewal) =>
        Effect.flatMap(KeptRenewals.toOperation(renewal), (operation) =>
          sync.keep([operation]),
        ).pipe(Effect.catchTags({ SqlError: Effect.die })),
      keepServed: sync.keepServed.pipe(Effect.catchTags({ SqlError: Effect.die })),
      toResend: (newest) =>
        Effect.flatMap(sync.toResend(newest), (operations) =>
          Effect.forEach(operations, KeptRenewals.fromOperation, { concurrency: 1 }),
        ).pipe(Effect.catchTags({ SqlError: Effect.die })),
      opened: (boxes, keys, record) =>
        sync.opened(boxes, keys, record).pipe(Effect.catchTags({ SqlError: Effect.die })),
    }),
  ),
);

/**
 * Whether an entry waits for a notebook key only another device holds: one of this device's own,
 * which the engine holds back for it, or one that arrived and stays closed. Not once the account's
 * key was renewed past this device's, which unlocking again brings.
 */
export const entryWaits = (
  sync: SyncClient.Interface,
  { held, behind }: Pick<SyncClient.Status, "held" | "behind">,
): Effect.Effect<boolean> => {
  const reason = Option.getOrUndefined(held);

  if (behind || reason === "keys-behind") return Effect.succeed(false);

  return reason === "key-missing" || reason === "old-epoch" || reason === "retry"
    ? Effect.succeed(true)
    : Effect.catchTags(sync.unopened, { SqlError: Effect.die });
};

/** Where this device stands with the notebook's key. */
export type Status = Data.TaggedEnum<{
  /** The device holds the root key. */
  Unlocked: {};
  /**
   * The account has a key, and this device doesn't hold it: "Notizbuch entsperren". With the ways in
   * that open it once the server listed them, also a card nobody confirmed.
   */
  Locked: { readonly opens: Option.Option<{ readonly passkey: boolean; readonly card: boolean }> };
  /** The device holds no key, and the server gave no answer, so it can't tell which of the two. */
  Unanswered: { readonly why: ServerCall.Why };
  /**
   * A public computer forgets the key at sign-out, so it starts an account's notebook only with a
   * Notfallkarte that waits here to keep the key's way back.
   */
  NotHere: {};
}>;

export const Status = Data.taggedEnum<Status>();

/** Locked, before the server said what opens it. */
const stillLocked = Status.Locked({ opens: Option.none() });

/** Whether the device can read the notebook: `None` only while the status loads. */
export const unlocked = (status: AsyncResult.AsyncResult<Status, unknown>) =>
  AsyncResult.isInitial(status)
    ? Option.none()
    : status.pipe(
        AsyncResult.value,
        Option.exists((now) => now._tag === "Unlocked"),
        Option.some,
      );

/**
 * Whether the notebook is locked here, which only the server's answer can say. A status without an
 * answer, or one the device's store refused, is `unopened`.
 */
export const locked = (status: AsyncResult.AsyncResult<Status, unknown>) =>
  status.pipe(
    AsyncResult.value,
    Option.exists((now) => now._tag === "Locked" || now._tag === "NotHere"),
  );

/** Why the device doesn't know yet whether its notebook opens, once a try to find out ended. */
export const unopened = (status: AsyncResult.AsyncResult<Status, unknown>) =>
  Option.match(AsyncResult.value(status), {
    onNone: () =>
      AsyncResult.isFailure(status) ? Option.some("not-stored" as const) : Option.none(),
    onSome: (now) => (now._tag === "Unanswered" ? Option.some(now.why) : Option.none()),
  });

/**
 * What a locked notebook says, naming only ways in that exist. None are known while the status
 * failed, and a passkey this device just `refused` opens nothing here.
 */
export const lockedSentence = (
  status: AsyncResult.AsyncResult<Status, unknown>,
  refused: Option.Option<Reason>,
) => {
  const ways = Option.flatMap(AsyncResult.value(status), (now) =>
    now._tag === "Locked" ? now.opens : Option.none(),
  );

  const locked = "Dein Notizbuch ist gesperrt.";

  if (Option.isNone(ways)) return locked;
  const { card } = ways.value;
  const passkey = ways.value.passkey && !Option.contains(refused, "passkey-no-match");

  if (!card && !passkey) {
    return `${locked} Öffne Studienbuch auf einem Gerät, auf dem dein Notizbuch noch offen ist, und erstell dort eine Notfallkarte. Damit entsperrst du es hier.`;
  }

  const means = [passkey ? "deinem Passkey" : "", card ? "deiner Notfallkarte" : ""];

  return `${locked} Du entsperrst es mit ${means.filter((each) => each !== "").join(" oder ")}.`;
};

export const Reason = Schema.Literals([
  "typo",
  "length",
  // The card or passkey opened nothing here, which is all the device can say about it.
  "no-match",
  "passkey-no-match",
  // The server retired the card. Only its own refusal says so (`refusedCard`).
  "retired",
  "untrusted",
  "update",
  "too-many",
  ...ServerCall.Why.literals,
  "not-fresh",
  "stale",
  "renewal-due",
  "locked",
  "signed-out",
  "not-this-card",
  "not-stored",
  "not-staged",
  "keys-missing",
  "no-way-in",
  "elsewhere",
  "unreviewed",
]);

export type Reason = typeof Reason.Type;

/** Why a key operation didn't happen, in words a screen can show (`sentence`). */
export class Problem extends Schema.TaggedError<Problem, { readonly brand: unique symbol }>()(
  "NotebookKeys.Problem",
  { reason: Reason },
) {}

const notTheAccounts =
  "Diese Notfallkarte passt nicht zu deinem Konto. Vielleicht ist es eine ältere Karte, die du ersetzt hast, oder die Karte eines anderen Kontos.";

export const sentence: Record<Reason, string> = {
  typo: "Da stimmt ein Zeichen nicht. Vergleich den Code noch einmal mit deiner Karte.",
  length: "Der Code hat 28 Zeichen. Vergleich ihn noch einmal mit deiner Karte.",
  "no-match": notTheAccounts,
  retired: notTheAccounts,
  "passkey-no-match":
    "Du bist angemeldet. Dein Passkey kann dein Notizbuch auf diesem Gerät nicht öffnen. Nimm deine Notfallkarte, oder erstell eine auf einem Gerät, das dein Notizbuch noch öffnet.",
  untrusted:
    "Der Schlüssel vom Server passt nicht zu deinem Konto, deshalb bleibt dein Notizbuch gesperrt.",
  update: "Diese Version der App kennt deinen Schlüssel noch nicht. Aktualisiere die App.",
  "too-many": "Zu viele Versuche. Probier es morgen wieder.",
  offline: "Dafür brauchst du einmal Internet.",
  busy: "Unser Server hat gerade sehr viel zu tun. Es ist nichts verloren. Versuch es gleich noch einmal.",
  "server-error":
    "Beim Server ist gerade etwas schiefgelaufen. Es ist nichts verloren. Versuch es gleich noch einmal.",
  "not-fresh": "Melde dich kurz neu an, dann geht es weiter.",
  stale: "Der Schlüssel auf diesem Gerät ist nicht mehr aktuell.",
  "renewal-due":
    "Dein Notizbuch bekommt gerade einen neuen Schlüssel. Versuch es gleich noch einmal.",
  locked: "Entsperre zuerst dein Notizbuch.",
  "signed-out": "Du bist auf diesem Gerät abgemeldet. Melde dich neu an.",
  "not-this-card":
    "Das ist nicht der Code von dieser Karte. Vergleich ihn noch einmal mit deiner Notfallkarte.",
  "not-stored":
    "Dieses Gerät konnte das gerade nicht speichern oder lesen. Versuch es noch einmal.",
  "not-staged":
    "Diese Notfallkarte gilt noch nicht. Erstell sie noch einmal, deine alte gilt so lange weiter.",
  "keys-missing":
    "Dein Notizbuch kann hier gerade keinen neuen Schlüssel bekommen, weil ältere Schlüssel noch nicht angekommen sind. Versuch es gleich noch einmal.",
  // Keeping the card comes first: replacing it ends the other sessions of an account without an
  // address, and a lost phone whose session ended that way no longer wipes itself.
  "no-way-in":
    "Danach käme kein Weg mehr in dein Notizbuch. Behalte deine Notfallkarte, oder erstell zuerst eine, wenn du keine hast.",
  elsewhere: "Hier geht das gerade nicht. Mach es auf einem Gerät, das dein Notizbuch öffnet.",
  unreviewed: "Bestätige zuerst, welche Geräte dir gehören.",
};

/**
 * How a student loses the notebook that only this device opens, for every screen that says so.
 * `device` names it where the sentence before doesn't. Words approved by the legal thread on
 * 25.12.2026.
 */
export const lossHere = (risk: StoragePersistence.Risk, device = "es") => {
  switch (risk) {
    case "browser":
      return "Dein Browser kann Studienbuch von selbst löschen, manchmal schon wenn du es eine Woche nicht öffnest. Dann sind deine Einträge weg.";
    case "window":
      return privateWindow;
    case "app":
      return `Geht ${device} verloren oder kaputt oder löschst du die App, sind deine Einträge weg.`;
    case "none":
      return `Geht ${device} verloren oder kaputt, sind deine Einträge weg.`;
  }
};

/** What a private window does with everything written in it. */
export const privateWindow =
  "Privates Fenster: Was du hier einträgst, ist weg, sobald du die Seite neu lädst oder das Fenster schließt.";

const problem = (reason: Reason) => Problem.make({ reason });

/** While a renewal is due the server takes no new card, so the student can't make one first. */
const noWayIn = (state: Keys.State) => problem(state.renewal ? "elsewhere" : "no-way-in");

/** How every server call's common failures read on a screen, spread into `catchTags`. */
const fromServer = {
  "KeyServer.Unreachable": ({ why }: KeyServer.Unreachable) => Effect.fail(problem(why)),
  "Keys.SignedOut": () => Effect.fail(problem("signed-out")),
};

const accountId = Effect.map(Ports.Session, (session) => session.accountId);

const rootKeyLength = 32;

/** The root key this device holds. */
const heldRootKey = Effect.map(
  Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("root-key")),
  (held) =>
    Option.map(
      Option.filter(held, (bytes) => bytes.length === rootKeyLength),
      (bytes) => Redacted.make(bytes),
    ),
);

/** Whether this device can read the notebook's entries, asking nobody. */
export const holdsKey = Effect.map(heldRootKey, Option.isSome);

const heldSeed = Effect.map(
  Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("device-seed")),
  Option.map((bytes) => Redacted.make(bytes)),
);

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/** A new wrapper of `kind` for `secret`. Our own keys and formats can't fail it, so it dies. */
const wrap = Effect.fn("NotebookKeys.wrap")(function* (
  kind: Wrapper.Kind,
  secret: Redacted.Redacted<Uint8Array>,
  keys: AccountKey.Keys,
  where: {
    readonly place?: Wrapper.Method["place"];
    readonly credentialId?: string;
    readonly id?: string;
  } = {},
) {
  const id = where.id ?? (yield* Ids.random);
  const method = { id, kind, place: where.place ?? "", credentialId: where.credentialId ?? "" };

  return Keys.Sealed.make(yield* Effect.orDie(Wrapper.create(method, secret, keys)));
});

const firstRecord = (keys: AccountKey.Keys) => Effect.orDie(AccountKey.record(keys, "first"));

/**
 * What `rootKey` derives for `account` at `generation`: the engine's keys when they are of the same
 * root key, account and generation, as on every start. Deriving computes two public keys, long
 * enough to hold up a phone's screen, so the device does it once.
 */
const keysOf = Effect.fn("NotebookKeys.keysOf")(function* (
  rootKey: Redacted.Redacted<Uint8Array>,
  account: string,
  generation: number,
) {
  const held = Option.filter(
    yield* (yield* Keyring).held(generation),
    (keys) =>
      keys.accountId === account &&
      keys.generation === generation &&
      sameBytes(Redacted.value(keys.rootKey), Redacted.value(rootKey)),
  );

  return Option.isSome(held)
    ? held.value
    : yield* Effect.orDie(AccountKey.derive(rootKey, account, generation));
});

/**
 * The keys of the newest record, if this device's root key derives them for the signed-in account.
 * A device whose key the newest generation doesn't match never writes under it.
 */
const ownKeys = Effect.fn("NotebookKeys.ownKeys")(function* (
  rootKey: Redacted.Redacted<Uint8Array>,
  records: ReadonlyArray<AccountKey.Record>,
) {
  const account = yield* accountId;
  const newest = records.at(-1);

  if (newest === undefined || newest.accountId !== account) return Option.none<AccountKey.Keys>();

  const keys = yield* keysOf(rootKey, account, newest.generation);

  return AccountKey.matches(keys, newest) ? Option.some(keys) : Option.none();
});

/** The account's keys on this device for adding a method: unlocked, and the newest generation. */
const current = Effect.gen(function* () {
  const rootKey = yield* heldRootKey;

  if (Option.isNone(rootKey)) return yield* problem("locked");

  const state = yield* (yield* KeyServer.Service).state.pipe(Effect.catchTags({ ...fromServer }));

  const keys = yield* ownKeys(rootKey.value, state.records);

  if (Option.isNone(keys)) return yield* problem("stale");

  return { keys: keys.value, state };
});

/**
 * Every step that changes `root-key`, `pending-key` or `pending-card`, or sends a key or a wrapper,
 * takes this one permit per account. Two first-key steps at once could each make a key, and the
 * second one's refusal would delete the first's, which the server kept (Sol N3).
 */
export class Guard extends Context.Service<Guard, Semaphore.Semaphore>()(
  "@stu/app/features/keys/NotebookKeys/Guard",
) {}

/** A passkey's PRF output, and the passkey it came from. */
interface PasskeyOutput {
  readonly credentialId: string;
  readonly prf: Redacted.Redacted<Uint8Array>;
}

/**
 * The passkey the student used on this device last, for as long as that sign-in may add a link
 * (`Keys.freshSignInMinutes`) and no other one took its place, so it links itself again after a
 * renewal dropped its link (`relink`). In memory only: after a restart it takes its next use here.
 */
export class PasskeyAtHand extends Context.Service<
  PasskeyAtHand,
  {
    readonly get: Effect.Effect<Option.Option<PasskeyOutput>>;
    readonly hold: (output: PasskeyOutput) => Effect.Effect<void>;
    readonly forget: Effect.Effect<void>;
  }
>()("@stu/app/features/keys/NotebookKeys/PasskeyAtHand") {}

/** What the key steps of one account share while its notebook is open here, never two accounts. */
export const guard = Layer.effect(PasskeyAtHand)(
  Effect.gen(function* () {
    const { token } = yield* Ports.Session;

    const held = yield* Ref.make(
      Option.none<{
        readonly output: PasskeyOutput;
        readonly usedIn: Option.Option<Redacted.Redacted>;
      }>(),
    );

    const timer = yield* FiberHandle.make();
    const forget = Ref.set(held, Option.none());
    yield* Effect.addFinalizer(() => forget);

    return PasskeyAtHand.of({
      get: Effect.zipWith(Ref.get(held), token, (all, now) =>
        all.pipe(
          Option.filter(({ usedIn }) => SessionStore.sameToken(usedIn, now)),
          Option.map(({ output }) => output),
        ),
      ),
      hold: Effect.fn("NotebookKeys.PasskeyAtHand.hold")(function* (output) {
        yield* Ref.set(held, Option.some({ output, usedIn: yield* token }));
        const limit = Duration.minutes(Keys.freshSignInMinutes);
        yield* FiberHandle.run(timer, Effect.delay(forget, limit));
      }),
      forget: Effect.andThen(FiberHandle.clear(timer), forget),
    });
  }),
).pipe(Layer.merge(Layer.effect(Guard)(Semaphore.make(1))), Layer.fresh);

const guarded = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Guard, (permit) => Semaphore.withPermit(permit)(effect));

/**
 * Publishes generation 0 of `keys` with this device's wrapper: the one call of `Keys.init`.
 * Answers whether the account's chain is now this key's; another chain, or a key the server lost
 * while a sealed notebook still uses it (`KeysLost`), answers false.
 */
const publish = Effect.fn("NotebookKeys.publish")(function* (
  keys: AccountKey.Keys,
  seed: Redacted.Redacted<Uint8Array>,
  wrapperId: Option.Option<string>,
) {
  const wrapper = yield* wrap(
    "device",
    seed,
    keys,
    Option.match(wrapperId, {
      onNone: () => ({}),
      onSome: (id) => ({ id }),
    }),
  );

  return yield* (yield* KeyServer.Service).init(yield* firstRecord(keys), wrapper).pipe(
    Effect.as(true),
    Effect.catchTags({
      "Keys.ChainExists": () => Effect.succeed(false),
      "Keys.KeysLost": () => Effect.succeed(false),
      "Keys.Invalid": Effect.die,
    }),
  );
});

/**
 * The keys of the newest record from the device's root key. A device the account renewed its key
 * past first picks up the new one from its own seal (`Keyring.renewTo`).
 */
const caughtUp = Effect.fn("NotebookKeys.caughtUp")(function* (
  rootKey: Redacted.Redacted<Uint8Array>,
  records: ReadonlyArray<AccountKey.Record>,
) {
  const keys = yield* ownKeys(rootKey, records);
  const newest = records.at(-1);

  if (Option.isSome(keys) || newest === undefined) return keys;

  if (!(yield* (yield* Keyring).renewTo(newest.generation))) return keys;
  const renewed = yield* heldRootKey;

  return Option.isNone(renewed) ? keys : yield* ownKeys(renewed.value, records);
});

/** Whether `rootKey` derives an older generation of the account's chain. */
const older = Effect.fn("NotebookKeys.older")(function* (
  rootKey: Redacted.Redacted<Uint8Array>,
  records: ReadonlyArray<AccountKey.Record>,
) {
  const account = yield* accountId;

  for (const record of records) {
    const keys = yield* Effect.orDie(AccountKey.derive(rootKey, account, record.generation));

    if (AccountKey.matches(keys, record)) return true;
  }

  return false;
});

/**
 * Sends this device's wrapper at `keys` unless the server lists one for its seed under this
 * session, the only one whose seal reaches it (`Keys.ownSeal`), and answers whether it holds one
 * now. One under a session the device no longer uses, as after "Kurz bestätigen" whose sign-out
 * failed, stays until that session ends.
 */
const ownWrapper = Effect.fn("NotebookKeys.ownWrapper")(function* (
  keys: AccountKey.Keys,
  seed: Redacted.Redacted<Uint8Array>,
  state: Keys.State,
) {
  const mine = yield* Effect.orDie(Wrapper.derive("device", seed, keys.accountId));

  const listed = state.wrappers.some(
    ({ statement, own }) => own && sameBytes(statement.publicKey, mine.publicKey),
  );

  if (listed) return true;

  return yield* (yield* KeyServer.Service)
    .addWrapper(yield* wrap("device", seed, keys), Option.none())
    .pipe(
      Effect.as(true),
      Effect.catchTags({
        ...fromServer,
        // This session added its device's wrapper already, under another seed, or a server from
        // before `own` marks none.
        "Keys.Invalid": () =>
          Effect.as(Effect.logWarning("The server took no device wrapper"), false),
        // The account renewed its key, or a renewal is due that this session is older than.
        "Keys.Stale": () =>
          Effect.as(Effect.logWarning("The server takes no device wrapper yet"), false),
        "Keys.NotFresh": Effect.die,
      }),
    );
});

/**
 * The next generation of `keys`, sealed to every device, card and staged card `state` lists that the
 * newest generation endorses, except the `dropped` wrappers, with a box for each sealed space's
 * next key epoch (`SyncClient.renewal`). Fails `keys-missing` while the notebook's keys aren't all
 * here, and `noWayIn` when no way in would keep it.
 */
const nextKey = Effect.fn("NotebookKeys.nextKey")(function* (
  keys: AccountKey.Keys,
  state: Keys.State,
  dropped: ReadonlySet<string>,
) {
  const newest = state.records.at(-1);

  if (newest === undefined || !AccountKey.matches(keys, newest)) return yield* problem("stale");
  const next = yield* Effect.orDie(AccountKey.generate(keys.accountId, keys.generation + 1));
  const record = yield* Effect.orDie(AccountKey.record(next, { keys, record: newest }));

  // A statement the newest generation doesn't endorse gets no key; the server drops it too.
  const sealTo = Effect.fn("NotebookKeys.sealTo")(function* (
    statements: ReadonlyArray<Wrapper.Statement>,
  ) {
    const sealed: Array<Keys.Sealed> = [];

    for (const statement of statements) {
      const kept = yield* Effect.result(Wrapper.reendorse(statement, newest, next));

      if (Result.isSuccess(kept)) {
        const seal = yield* Effect.orDie(Wrapper.seal(kept.success, next));
        sealed.push(Keys.Sealed.make({ statement: kept.success, seal }));
      } else if (kept.failure._tag === "E2ee.Unsupported") {
        return yield* problem("update");
      }
    }

    return sealed;
  });

  // The devices and the card are the server's list, which the student sees and removes from (ADR
  // 0026). A passkey link says nothing about which passkey made it, so none gets the new key: the
  // passkey at hand gets a new link instead (ADR 0043).
  const wrappers = yield* sealTo(
    state.wrappers
      .map(({ statement }) => statement)
      .filter(({ id, kind }) => kind !== Wrapper.kindByte.prf && !dropped.has(id)),
  );

  const staged = yield* sealTo(state.staged);
  const rekeyed = yield* (yield* Keyring).rekey(next, record);

  if (Option.isNone(rekeyed)) return yield* problem("keys-missing");

  // Read last: `rekey` waits for a sync round, and somebody else may have signed in meanwhile.
  const atHand = yield* (yield* PasskeyAtHand).get;

  const links = Option.isNone(atHand)
    ? []
    : [yield* wrap("prf", atHand.value.prf, next, { credentialId: atHand.value.credentialId })];

  if (wrappers.length + links.length === 0) return yield* noWayIn(state);
  const sealed = new Set(wrappers.map(({ statement }) => statement.id));

  return {
    next,
    /** Whether a device or a confirmed card keeps the key, whatever becomes of the new link. */
    stays: state.wrappers.some((each) => each.confirmed && sealed.has(each.statement.id)),
    records: [...state.records, record],
    rotation: Keys.Rotation.make({ record, wrappers, staged, links, ...rekeyed.value }),
  };
});

/**
 * Keeps the key `nextKey` built, once the server took its rotation and answered it as `kept`. The
 * renewal first: a device that stops in between picks up the key from its own seal, and one that
 * had the key but not the renewal could never send it again.
 */
const install = Effect.fn("NotebookKeys.install")(function* (
  {
    next,
    records,
    rotation,
  }: {
    readonly next: AccountKey.Keys;
    readonly records: ReadonlyArray<AccountKey.Record>;
    readonly rotation: Keys.Rotation;
  },
  kept: Keys.Kept,
) {
  const keyring = yield* Keyring;
  yield* keyring.keep(kept);
  yield* keyring.opened(rotation.boxes, next, rotation.record);

  yield* keyring
    .unlock(next, records)
    .pipe(Effect.catchTags({ "E2ee.Untrusted": () => Effect.fail(problem("untrusted")) }));
});

/**
 * Renews the account's root key once a removal made that due (recovery.md, "Renewing R after a
 * lost phone"), sealed to every listed wrapper and staged card `keys` endorses. Another device that
 * renewed first, or older notebook keys that haven't arrived, leave it to that device or the next
 * start. Answers the new keys, if any, and fails `not-fresh` while the student's review is due.
 */
const renew = Effect.fn("NotebookKeys.renew")(function* (keys: AccountKey.Keys) {
  const server = yield* KeyServer.Service;
  const state = yield* server.state.pipe(Effect.catchTags({ ...fromServer }));
  const newest = state.records.at(-1);

  if (!state.renewal || newest === undefined || !AccountKey.matches(keys, newest)) {
    return Option.none<AccountKey.Keys>();
  }

  if (state.renewalWaitsUntil !== null) return yield* problem("elsewhere");
  const built = yield* nextKey(keys, state, new Set());

  const kept = yield* server.rotate(built.rotation).pipe(
    Effect.catchTags({
      ...fromServer,
      "Keys.Stale": () => Effect.fail(problem("stale")),
      "Keys.NotFresh": () => Effect.fail(problem("not-fresh")),
      // The server left the new link out, as when the sign-in got too old for one meanwhile, or as a
      // server of the release before does. Then nothing is left that surely opens the notebook: no
      // way in at all, or a card nobody confirmed in place of a passkey's link.
      "Keys.Invalid": (refused) =>
        built.stays ? Effect.die(refused) : Effect.fail(noWayIn(state)),
    }),
  );

  yield* install(built, kept);

  return Option.some(built.next);
});

/**
 * Sends the renewals again that a restore of the server took back (ADR 0046), and answers whether
 * the server's chain may have changed. It signs nothing new and moves no key of this device. The
 * server takes them up to the first that doesn't fit: one another device sent already counts as
 * `applied`, and after a `fork` the device's key matches the account no more (`mismatch`).
 */
const resend = Effect.fn("NotebookKeys.resend")(function* (state: Keys.State) {
  const newest = state.records.at(-1);

  if (newest === undefined) return false;
  const takenBack = yield* (yield* Keyring).toResend(newest.generation);

  if (takenBack.length === 0) return false;

  const { outcomes } = yield* (yield* KeyServer.Service)
    .resend(takenBack)
    .pipe(Effect.catchTags({ ...fromServer }));

  if (outcomes.some((outcome) => outcome !== "applied")) {
    yield* Effect.logWarning("The server didn't take a renewal again", { outcomes });
  }

  return true;
});

/** How many renewals one step makes: a server that always has one due can't hold the step. */
const renewalsAtOnce = 10;

/**
 * Renews until none is due, and answers the newest keys. After a restore, one renewal can leave the
 * next one due: each brings a notebook one key epoch closer to the newest one its devices hold.
 */
const renewUntilDone = Effect.fn("NotebookKeys.renewUntilDone")(function* (keys: AccountKey.Keys) {
  let newest = keys;

  for (let made = 0; made < renewalsAtOnce; made += 1) {
    const next = yield* renew(newest);

    if (Option.isNone(next)) break;
    newest = next.value;
  }

  return newest;
});

/**
 * Sends this device's own wrapper unless the server lists it, so a list read after it holds this
 * device, as after "Kurz bestätigen" replaced its session. A locked device answers `locked`.
 */
export const ownWrapperNow = guarded(
  Effect.gen(function* () {
    const { keys, state } = yield* current;
    const seed = yield* heldSeed;

    if (Option.isSome(seed)) yield* ownWrapper(keys, seed.value, state);
  }),
);

/**
 * Removes ways in through `send`, which carries the renewal of this device's key built from
 * `state` without the `dropped` wrappers (`WaysIn.removeKept`), and keeps the new key once that went
 * through. After a lost answer, `reconcile` picks the new key up from this device's own seal.
 * `passkeys` are the credentials of those that go, so one of them at hand gets no new link.
 */
export const removeRenewing = <E, R>(
  state: Keys.State,
  dropped: ReadonlySet<string>,
  send: (rotation: Keys.Rotation) => Effect.Effect<Keys.Kept, E, R>,
  passkeys: ReadonlySet<string> = new Set(),
) =>
  guarded(
    Effect.gen(function* () {
      const rootKey = yield* heldRootKey;

      if (Option.isNone(rootKey)) return yield* problem("locked");
      const keys = yield* ownKeys(rootKey.value, state.records);

      if (Option.isNone(keys)) return yield* problem("stale");
      const atHand = yield* PasskeyAtHand;

      if (Option.exists(yield* atHand.get, ({ credentialId }) => passkeys.has(credentialId))) {
        yield* atHand.forget;
      }

      // As on a public computer, which has no wrapper. A card the student hasn't confirmed keeps no
      // way in, as nobody may have its code.
      const stays = state.wrappers.some(
        ({ statement, confirmed }) =>
          confirmed && statement.kind !== Wrapper.kindByte.prf && !dropped.has(statement.id),
      );

      if (!stays && Option.isNone(yield* atHand.get)) {
        return yield* noWayIn(state);
      }

      const built = yield* nextKey(keys.value, state, dropped);

      yield* install(built, yield* send(built.rotation));
    }),
  );

/** Hears the key state `reconcile` read before it renewed. */
const Read = Context.Reference<(state: Keys.State) => Effect.Effect<void>>(
  "@stu/app/features/keys/NotebookKeys/Read",
  { defaultValue: () => () => Effect.void },
);

/**
 * Renews until none is due, through `send`, which names no way in to remove: what a review renewed
 * once can leave the next renewal due (`renewUntilDone`). Only the wrappers in `reviewed`, the ones
 * the student kept, get a key.
 */
export const renewReviewed = Effect.fn("NotebookKeys.renewReviewed")(function* <E, R>(
  reviewed: ReadonlySet<string>,
  send: (rotation: Keys.Rotation) => Effect.Effect<Keys.Kept, E, R>,
) {
  const server = yield* KeyServer.Service;

  for (let made = 0; made < renewalsAtOnce; made += 1) {
    const state = yield* server.state.pipe(Effect.catchTags({ ...fromServer }));

    if (!state.renewal) return;
    const listed = state.wrappers.map(({ statement }) => statement.id);

    yield* removeRenewing(state, new Set(listed.filter((id) => !reviewed.has(id))), send);
  }
});

/**
 * How the device's root key stands with the account's chain (`reconcile`). Every one but the last two
 * holds its newest generation.
 */
export type Reconciled =
  | "current"
  /** A due renewal waits for the student's review of the ways in. */
  | "unreviewed"
  /**
   * A due renewal waits for the student's sign-in here: after a reset by the passkey, or by the clock
   * (`Keys.State.renewalWaitsUntil`), and for a new one where this session's device isn't listed.
   */
  | "unconfirmed"
  /** A due renewal waits for another device, which holds a notebook key this one lacks. */
  | "keys-missing"
  /** A renewal sent again dropped the Notfallkarte, and the student makes a new one. */
  | "card-dropped"
  /** The device's own seal didn't bring the newest generation; unlocking again does. */
  | "behind"
  /** None of the chain's generations is the device's key. */
  | "mismatch";

/** Hears how `reconcile` found the device, before another key step may change that. */
export const Stood = Context.Reference<(stands: Reconciled) => Effect.Effect<void>>(
  "@stu/app/features/keys/NotebookKeys/Stood",
  { defaultValue: () => () => Effect.void },
);

/**
 * Makes sure the server holds this device's generation 0, and its device wrapper under the session
 * it holds now, whose seal alone reaches it, after a lost answer, a restore or a new session. Sends
 * the renewals a restore took back again before it judges the chain, then renews the root key until
 * none is due. Publishes only the device's own record and never adopts another chain.
 */
export const reconcile = guarded(
  Effect.gen(function* () {
    const rootKey = yield* heldRootKey;
    const seed = yield* heldSeed;

    if (Option.isNone(rootKey)) return "current" satisfies Reconciled;
    const ask = (yield* KeyServer.Service).state.pipe(Effect.catchTags({ ...fromServer }));
    const found = yield* ask;
    const state = (yield* resend(found)) ? yield* ask : found;

    yield* (yield* Read)(state);

    if (state.records.length === 0) {
      if (Option.isNone(seed)) return "current" satisfies Reconciled;
      const keys = yield* Effect.orDie(AccountKey.derive(rootKey.value, yield* accountId, 0));

      const published = yield* publish(keys, seed.value, Option.none()).pipe(
        Effect.catchTags({ ...fromServer }),
      );

      return published ? "current" : "mismatch";
    }

    const keys = yield* caughtUp(rootKey.value, state.records);

    if (Option.isNone(keys)) {
      return (yield* older(rootKey.value, state.records)) ? "behind" : "mismatch";
    }

    // The engine keeps the key and its generation in two stores; a crash between the two writes
    // leaves it deriving another generation, which this puts right and is free otherwise.
    const kept = yield* (yield* Keyring)
      .unlock(keys.value, state.records)
      .pipe(Effect.as(true), Effect.catchTags({ "E2ee.Untrusted": () => Effect.succeed(false) }));

    if (!kept) return "mismatch" satisfies Reconciled;

    const held = Option.isNone(seed) || (yield* ownWrapper(keys.value, seed.value, state));

    const stands =
      state.renewal && !(yield* demoSignIn)
        ? yield* renewUntilDone(keys.value).pipe(
            Effect.tap((newest) =>
              held || Option.isNone(seed) ? Effect.void : ownWrapper(newest, seed.value, state),
            ),
            Effect.as("current" as const),
            Effect.catchTags({
              "NotebookKeys.Problem": Effect.fnUntraced(function* (refused) {
                // Without an answer the device stands as it did, and tries again (`untilAnswered`).
                if (isUnanswered(refused.reason)) return yield* refused;

                yield* Effect.logWarning("The account's key wasn't renewed", {
                  reason: refused.reason,
                });

                if (refused.reason === "not-fresh") return "unreviewed" as const;

                if (refused.reason === "keys-missing") return "keys-missing" as const;

                // A public computer has no key of its own, so only the passkey helps there.
                if (
                  refused.reason === "elsewhere" &&
                  (state.untilRenewal.length > 0 || !(yield* Device.PublicComputer))
                ) {
                  return "unconfirmed" as const;
                }

                // Another device renewed first, and its key is here for this one.
                if (refused.reason === "stale")
                  yield* caughtUp(rootKey.value, (yield* ask).records);

                return "current" as const;
              }),
            }),
          )
        : "current";

    return stands === "current" && state.droppedCard
      ? "card-dropped"
      : (stands satisfies Reconciled);
  }).pipe(Effect.tap((stands) => Effect.flatMap(Stood, (tell) => tell(stands)))),
);

/**
 * Runs the renewal of `renewFirst` where leaving the page doesn't end it (`KeysState.mayRenew`): a
 * public computer has no seal of its own to pick up a key the server took and it didn't keep.
 */
export const Around = Context.Reference<
  <A, E, R>(renewal: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
>("@stu/app/features/keys/NotebookKeys/Around", { defaultValue: () => (renewal) => renewal });

/**
 * Renews the key now, for a step the server takes only after a due renewal. Fails with what the step
 * waits for where this device can't bring that about by itself.
 */
export const renewFirst = Effect.gen(function* () {
  if (!(yield* holdsKey)) return yield* problem("locked");

  const around = yield* Around;

  switch (yield* around(reconcile)) {
    case "unreviewed":
      return yield* problem("unreviewed");
    case "unconfirmed":
      return yield* problem("not-fresh");
    case "keys-missing":
      return yield* problem("elsewhere");
    case "behind":
    case "mismatch":
      return yield* problem("stale");
    case "current":
    case "card-dropped":
  }

  const { renewal } = yield* (yield* KeyServer.Service).state.pipe(
    Effect.catchTags({ ...fromServer }),
  );

  if (renewal) return yield* problem((yield* Device.PublicComputer) ? "elsewhere" : "renewal-due");
});

/** The last moment the server's backup holds after a recent restore (`Keys.State.restoredTo`). */
export const restoredTo = Effect.flatMap(KeyServer.Service, (server) => server.state).pipe(
  Effect.map((state) => Option.fromNullOr(state.restoredTo)),
);

/**
 * Whether `reconcile` has work it doesn't know of: a renewal is due, or the account's key moved on,
 * as when another device sent a renewal again. It only reads the server's state.
 */
export const unsettled = Effect.gen(function* () {
  const state = yield* (yield* KeyServer.Service).state.pipe(Effect.catchTags({ ...fromServer }));
  const newest = state.records.at(-1);

  if (newest === undefined) return false;

  return state.renewal || Option.isNone(yield* (yield* Keyring).held(newest.generation));
});

/** Where the account's newest key hasn't reached the device, which unlocks again to get it. */
const lacksNewest = new Set<Reconciled>(["behind", "mismatch"]);

/**
 * Keeps the renewals the server still has, for a device `reconcile` found on the server's chain:
 * the server's would replace those of another chain. It takes no `Guard`, so no other key step
 * waits for it.
 */
export const keepServed = (stands: Reconciled) =>
  lacksNewest.has(stands) ? Effect.void : Effect.flatMap(Keyring, (keyring) => keyring.keepServed);

/** How often a key step goes again: while the server holds entries, or after it gave no answer. */
export const again = Schedule.min([
  Schedule.exponential("5 seconds"),
  Schedule.spaced("2 minutes"),
]);

const isProblem = Schema.is(Problem);

/** Whether a key step stopped only because the server gave no answer, so it may go again. */
export const isUnanswered = Schema.is(ServerCall.Why);

/** The first of `reasons` for which only the server's silence is to blame. */
export const unansweredIn = (reasons: ReadonlyArray<Option.Option<Reason>>) =>
  Option.firstSomeOf(reasons.map((reason) => Option.filter(reason, isUnanswered)));

/**
 * Runs a key step such as `reconcile` again (`again`) while the server gave it no answer: a request
 * lost on the way, or an answer that never came. Each try takes `Guard` on its own, so other steps
 * run in between, and `reconcile` reads the server first, so what the server took goes only once.
 */
export const untilAnswered = <A, E, R>(step: Effect.Effect<A, E, R>) =>
  Effect.retry(step, {
    schedule: again,
    while: (error) => isProblem(error) && isUnanswered(error.reason),
  });

/** A first device's new root key, its device seed and its wrapper's id, until the server took them. */
interface Pending {
  readonly rootKey: Redacted.Redacted<Uint8Array>;
  readonly seed: Redacted.Redacted<Uint8Array>;
  readonly wrapperId: string;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

// `pending-key` holds R(32) || seed(32) || UTF-8 of the wrapper's id.
const heldPending = Effect.map(
  Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("pending-key")),
  Option.flatMap((bytes) =>
    bytes.length > 2 * rootKeyLength
      ? Option.some<Pending>({
          rootKey: Redacted.make(bytes.slice(0, rootKeyLength)),
          seed: Redacted.make(bytes.slice(rootKeyLength, 2 * rootKeyLength)),
          wrapperId: textDecoder.decode(bytes.slice(2 * rootKeyLength)),
        })
      : Option.none(),
  ),
);

const newPending = Effect.gen(function* () {
  const suite = yield* CryptoSuite.Service;

  const pending: Pending = {
    rootKey: Redacted.make(yield* suite.randomBytes(rootKeyLength)),
    seed: Redacted.make(yield* suite.randomBytes(rootKeyLength)),
    wrapperId: yield* Ids.random,
  };

  yield* (yield* Ports.DeviceSecrets).set(
    "pending-key",
    new Uint8Array([
      ...Redacted.value(pending.rootKey),
      ...Redacted.value(pending.seed),
      ...textEncoder.encode(pending.wrapperId),
    ]),
  );

  return pending;
});

/**
 * The first device's key: made once and kept as `pending-key` before anything goes out, then
 * sent again after a lost answer until the server confirms it or another chain won. Runs under
 * `Guard`, so no second key is ever made beside it.
 */
const start = Effect.gen(function* () {
  const secrets = yield* Ports.DeviceSecrets;
  const held = yield* heldPending;

  // A device that pinned a key of this account makes no first one: the server lost the account's
  // chain or hides it, and a new chain would lock out every device that has no pin yet.
  if (Option.isNone(held) && Option.isSome(yield* (yield* Ports.KeyPin).get)) {
    return stillLocked;
  }

  const pending = Option.isSome(held) ? held.value : yield* newPending;
  const keys = yield* Effect.orDie(AccountKey.derive(pending.rootKey, yield* accountId, 0));
  const published = yield* publish(keys, pending.seed, Option.some(pending.wrapperId));

  if (published) {
    yield* secrets.set("device-seed", Redacted.value(pending.seed));
    // Its own record, which the server just took, so no pin refuses it.
    yield* (yield* Keyring)
      .unlock(keys, [yield* firstRecord(keys)])
      .pipe(Effect.catchTags({ "E2ee.Untrusted": Effect.die }));
  }

  yield* secrets.remove("pending-key");

  return published ? Status.Unlocked() : stillLocked;
});

/** The user signed in to this account as a persona (`SessionStore.Signed.demo`). */
const demoSignIn = Effect.gen(function* () {
  const account = yield* accountId;
  const signed = yield* (yield* SessionStore.Service).current;

  return Option.exists(signed, (each) => each.accountId === account && each.demo);
});

/**
 * A demo account's root key, which the server derives (ADR 0027). The device takes it only if it
 * derives the account's newest record. It keeps no device seed, so it publishes no wrapper, and
 * every device of the account asks again.
 */
const demoUnlock = Effect.fn("NotebookKeys.demoUnlock")(function* (
  records: ReadonlyArray<AccountKey.Record>,
) {
  const rootKey = yield* (yield* KeyServer.Service).demoRootKey;

  if (Option.isNone(rootKey)) return stillLocked;

  const keys = yield* ownKeys(rootKey.value, records);

  if (Option.isNone(keys)) {
    yield* Effect.logWarning("The demo key doesn't derive the account's key record");

    return stillLocked;
  }

  return yield* (yield* Keyring).unlock(keys.value, records).pipe(
    Effect.as(Status.Unlocked()),
    Effect.catchTags({
      "E2ee.Untrusted": () =>
        Effect.as(Effect.logWarning("The demo key doesn't chain from the pin"), stillLocked),
    }),
  );
});

/**
 * Where this device stands, asking the server when it holds no key, and starting or resending a
 * first key. Callers hold `Guard`.
 */
const keyStatus = Effect.gen(function* () {
  if (Option.isSome(yield* heldRootKey)) return Status.Unlocked();

  const { records, opening } = yield* (yield* KeyServer.Service).state;

  const opens = (kind: number) => opening.some(({ statement }) => statement.kind === kind);

  // A first device whose init answer was lost finds its own record there, and sends it again.
  if (records.length > 0 && Option.isNone(yield* heldPending)) {
    return (yield* demoSignIn)
      ? yield* demoUnlock(records)
      : Status.Locked({
          opens: Option.some({
            passkey: opens(Wrapper.kindByte.prf),
            card: opens(Wrapper.kindByte.code),
          }),
        });
  }

  // `settle` sends the waiting card's wrapper right after the key.
  if (records.length === 0 && (yield* Device.PublicComputer) && Option.isNone(yield* pendingCard)) {
    return Status.NotHere();
  }

  return yield* start;
}).pipe(
  Effect.catchTags({
    "KeyServer.Unreachable": ({ why }) => Effect.succeed(Status.Unanswered({ why })),
    "Keys.SignedOut": () => Effect.succeed(Status.Unanswered({ why: "offline" })),
  }),
);

/**
 * Where this device stands. A device that holds the key answers at once, without the network;
 * one without asks the server under `Guard`, and the first device of an account starts the
 * notebook's key right away.
 */
export const status = Effect.flatMap(heldRootKey, (held) =>
  Option.isSome(held) ? Effect.succeed(Status.Unlocked()) : guarded(keyStatus),
);

/**
 * Keeps a root key the device just recovered, with a seed for its own device wrapper unless it's a
 * public computer or has one already. `reconcile` publishes the wrapper after the unlock.
 */
const adopt = Effect.fn("NotebookKeys.adopt")(function* (
  keys: AccountKey.Keys,
  records: ReadonlyArray<AccountKey.Record>,
) {
  if (!(yield* Device.PublicComputer) && Option.isNone(yield* heldSeed)) {
    const seed = yield* (yield* CryptoSuite.Service).randomBytes(rootKeyLength);
    yield* (yield* Ports.DeviceSecrets).set("device-seed", seed);
  }

  yield* (yield* Keyring)
    .unlock(keys, records)
    .pipe(Effect.catchTags({ "E2ee.Untrusted": () => Effect.fail(problem("untrusted")) }));
});

/** How bad a failed recovery is, so the worst one names the reason. */
const severity = (error: E2ee.Failure) =>
  error._tag === "E2ee.Untrusted" ? 2 : error._tag === "E2ee.Unsupported" ? 1 : 0;

const reasonFor = (kind: "prf" | "code", worst: Option.Option<E2ee.Failure>): Reason => {
  const tag = Option.match(worst, { onNone: () => "none", onSome: (failure) => failure._tag });

  if (tag === "E2ee.Untrusted") return "untrusted";

  if (tag === "E2ee.Unsupported") return "update";

  return kind === "prf" ? "passkey-no-match" : "no-match";
};

const dropPasskey = Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
  secrets.remove("pending-passkey"),
);

const forgetPasskey = Effect.andThen(
  dropPasskey,
  Effect.flatMap(PasskeyAtHand, (atHand) => atHand.forget),
);

/**
 * Tries every wrapper the server sent for the method, and keeps the first key that checks out. A
 * chain that leaves the device's pin checks out for none (`Wrapper.recover`).
 */
const recoverWith = Effect.fn("NotebookKeys.recoverWith")(function* (
  kind: "prf" | "code",
  secret: Redacted.Redacted<Uint8Array>,
  fetchFor: Keys.Method,
) {
  const account = yield* accountId;
  const pin = Option.getOrUndefined(yield* (yield* Ports.KeyPin).get);

  const seals = yield* (yield* KeyServer.Service).fetchSeals(fetchFor).pipe(
    Effect.catchTags({
      ...fromServer,
      "Keys.TooManyAttempts": () => Effect.fail(problem("too-many")),
    }),
  );

  let worst = Option.none<E2ee.Failure>();

  for (const { statement, seal } of seals.wrappers) {
    const opened = yield* Effect.result(
      Wrapper.recover(kind, secret, account, statement, seal, seals.records, pin),
    );

    if (Result.isSuccess(opened)) {
      yield* adopt(opened.success, seals.records);

      // Nothing shows that a passkey's output kept here belongs to a passkey that opens it.
      if (kind === "code") yield* forgetPasskey;

      return;
    }

    if (Option.isNone(worst) || severity(opened.failure) > severity(worst.value)) {
      worst = Option.some(opened.failure);
    }
  }

  return yield* problem(reasonFor(kind, worst));
});

/**
 * Runs `recover` in place of a step that found the device's key `stale`: the account renewed its
 * key elsewhere, and the passkey or card at hand opens the newest one.
 */
const orRecover =
  <A, E, R>(recover: Effect.Effect<A, E, R>) =>
  (refused: Problem) =>
    refused.reason === "stale" ? recover : Effect.fail(refused);

/** A card's code as typed, checked on the device, so a typo never reaches the server. */
export const typedCard = (typed: string) =>
  Result.match(RecoveryCode.parse(typed), {
    onSuccess: Effect.succeed,
    onFailure: ({ reason }) => Effect.fail(problem(reason === "length" ? "length" : "typo")),
  });

/** What the card signs in with (`RecoveryCode.login`), as `Accounts.Login` sends it. */
export const cardLogin = Effect.fn("NotebookKeys.cardLogin")(function* (
  code: Redacted.Redacted<Uint8Array>,
) {
  const login = yield* RecoveryCode.login(code);

  return login.pipe(Redacted.value, Base64Url.encode, Redacted.make);
});

/**
 * "Mit der Notfallkarte": the code as typed opens a locked notebook. A typo stops before anything
 * leaves the device.
 */
export const unlockWithCode = Effect.fn("NotebookKeys.unlockWithCode")(function* (typed: string) {
  yield* guarded(unlockWith(yield* typedCard(typed)));
});

const unlockWith = Effect.fn("NotebookKeys.unlockWith")(function* (
  code: Redacted.Redacted<Uint8Array>,
) {
  const recover = Effect.gen(function* () {
    yield* recoverWith("code", code, Keys.RecoveryCode.make({}));
    const refused = yield* typedCounts(code);

    // A public computer has no key of its own to renew with, so there the card is what a renewal goes
    // to, once a passkey confirmed the sign-in.
    const keeps =
      Option.contains(refused, "not-fresh") &&
      (yield* Device.PublicComputer) &&
      Option.isNone(yield* pendingCard);

    if (keeps) yield* writeCard({ code, endsAtSaved: true, unsaved: false }, "typed");
  });

  const now = yield* keyStatus;

  if (now._tag === "Unanswered") return yield* problem(now.why);

  if (now._tag === "Locked") yield* recover;

  // An unlocked device whose key the account renewed elsewhere recovers the newest one.
  if (now._tag === "Unlocked") {
    yield* current.pipe(
      Effect.asVoid,
      Effect.catchTags({ "NotebookKeys.Problem": orRecover(recover) }),
    );
  }
});

/**
 * Sends a passkey's wrapper. Our own wrappers don't fail the server's checks, so a refusal dies.
 * `stale` here means a renewal came or became due since the device read the state.
 */
const add = (wrapper: Keys.Sealed) =>
  Effect.flatMap(KeyServer.Service, (server) => server.addWrapper(wrapper, Option.none())).pipe(
    Effect.catchTags({
      ...fromServer,
      "Keys.NotFresh": () => Effect.fail(problem("not-fresh")),
      "Keys.Stale": () => Effect.fail(problem("renewal-due")),
      "Keys.Invalid": Effect.die,
    }),
  );

/**
 * Sends a card's wrapper with its login, which signs in to an account that signed up without an
 * address. The server refuses a card that a newer one retired, as when another device replaced it
 * after this one's answer was lost.
 */
const addCard = (wrapper: Keys.Sealed, login: Redacted.Redacted) =>
  Effect.flatMap(KeyServer.Service, (server) =>
    server.addWrapper(wrapper, Option.some(login)),
  ).pipe(Effect.catchTags(refusedCard));

/**
 * Why the server doesn't take a card: `retired` once another card counts, or the student removed it.
 * `unstaged` only says that it holds no such card to confirm, so the next step sends it anew.
 */
const refusedCard = {
  ...fromServer,
  "Keys.NotFresh": () => Effect.fail(problem("not-fresh")),
  "Keys.Stale": () => Effect.fail(problem("stale")),
  "Keys.Invalid": ({ reason }: Keys.Invalid) =>
    Effect.fail(problem(reason === "unstaged" ? "not-staged" : "retired")),
};

/** Links the passkey that gave `prf`, and answers whether it did or found it linked already. */
const passkeyWrapper = Effect.fn("NotebookKeys.passkeyWrapper")(function* (
  credentialId: string,
  prf: Redacted.Redacted<Uint8Array>,
) {
  const { keys, state } = yield* current;
  const derived = yield* Effect.orDie(Wrapper.derive("prf", prf, keys.accountId));

  const ofPasskey = state.wrappers.filter(
    ({ statement }) =>
      statement.kind === Wrapper.kindByte.prf && statement.credentialId === credentialId,
  );

  const known = ofPasskey.some(({ statement }) =>
    sameBytes(statement.publicKey, derived.publicKey),
  );

  // The server takes no way in before the renewal, which may also drop a link it lists now: a
  // review ends the session that made it. So the output waits for the renewal (`relink`).
  if (state.renewal) return yield* problem("renewal-due");

  if (known || ofPasskey.length >= Keys.wrappersPerPasskey) return false;

  yield* add(yield* wrap("prf", prf, keys, { credentialId }));

  return true;
});

// A passkey that can't open this account's notebook is no use to keep; any other refusal may pass. A
// card stays until the server ends it (`answered`).
const useless = new Set<Reason>(["passkey-no-match", "untrusted", "update"]);

const PendingPasskey = Schema.fromJsonString(
  Schema.Struct({ credentialId: Schema.String, prf: Schema.Uint8ArrayFromBase64 }),
);

const decodePendingPasskey = Schema.decodeEffect(PendingPasskey);
const encodePendingPasskey = Schema.encodeEffect(PendingPasskey);

/**
 * A passkey's PRF output that may open the locked notebook here, or start its first key, once the
 * server answers, as after a sign-in or sign-up whose key step went offline. The next key step does
 * it without another prompt (`settlePasskey`). Only a device without the key stores one: an unlocked
 * one goes by its memory (`PasskeyAtHand`) and trusts no stored one.
 */
const pendingPasskey = Effect.flatMap(
  Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("pending-passkey")),
  Option.match({
    onNone: () => Effect.succeedNone,
    // Only this module writes it, so a value that doesn't parse is a defect.
    onSome: (bytes) =>
      decodePendingPasskey(textDecoder.decode(bytes)).pipe(
        Effect.orDie,
        Effect.map(({ credentialId, prf }): PasskeyOutput => ({
          credentialId,
          prf: Redacted.make(prf),
        })),
        Effect.asSome,
      ),
  }),
);

/** Holds a passkey's output for this key step and the ones after it, wherever the device stands. */
const holdPasskey = Effect.fn("NotebookKeys.holdPasskey")(function* (output: PasskeyOutput) {
  yield* (yield* PasskeyAtHand).hold(output);

  if (Option.isSome(yield* heldRootKey)) return;

  const text = yield* Effect.orDie(
    encodePendingPasskey({
      credentialId: output.credentialId,
      prf: Redacted.value(output.prf),
    }),
  );

  yield* (yield* Ports.DeviceSecrets).set("pending-passkey", textEncoder.encode(text));
});

/** The output `holdPasskey` holds. Asked before a step that may open the notebook here. */
const waitingPasskey = Effect.gen(function* () {
  if (Option.isNone(yield* heldRootKey)) return yield* pendingPasskey;
  yield* dropPasskey;

  return yield* (yield* PasskeyAtHand).get;
});

/** Keeps a sign-in's passkey output for the next key step, also one after a restart. */
export const keepPasskey = (
  credentialId: string,
  prf: Option.Option<Redacted.Redacted<Uint8Array>>,
) =>
  Option.match(prf, {
    onNone: () => Effect.void,
    onSome: (output) => guarded(holdPasskey({ credentialId, prf: output })),
  });

/**
 * Puts a passkey's output that `waits` here to work at `now`: a locked device opens the notebook
 * with it, an unlocked one sends its wrapper, or opens with it after the account renewed its key
 * elsewhere. It stays until that worked or never can, and no prompt is needed again.
 */
const settlePasskey = Effect.fn("NotebookKeys.settlePasskey")(function* (
  now: Status,
  waits: Option.Option<PasskeyOutput>,
) {
  const settled = (status: Status, reason = Option.none<Reason>()) => ({ status, passkey: reason });

  if (Option.isNone(waits)) return settled(now);
  const { credentialId, prf } = waits.value;

  // An older build kept a PRF output of any length. One no wrapper takes would fail every step.
  if (Redacted.value(prf).length !== Wrapper.secretLength.prf) {
    yield* dropPasskey;

    return settled(now);
  }

  const unlock = Effect.as(
    recoverWith("prf", prf, Keys.Passkey.make({ credentialId })),
    Status.Unlocked(),
  );

  const work = Effect.gen(function* () {
    switch (now._tag) {
      case "Locked":
        return yield* unlock;
      case "Unlocked":
        return yield* Effect.as(passkeyWrapper(credentialId, prf), now).pipe(
          Effect.catchTags({ "NotebookKeys.Problem": orRecover(unlock) }),
        );
      case "Unanswered":
        return yield* problem(now.why);
      case "NotHere":
        // No key starts on a public computer; a sign-in on an own device brings the output again.
        return yield* problem("passkey-no-match");
    }
  });

  const result = yield* work.pipe(
    Effect.map((status) => settled(status)),
    Effect.catchTags({
      "NotebookKeys.Problem": (refused) =>
        Effect.succeed(settled(now, Option.some(refused.reason))),
    }),
  );

  if (Option.exists(result.passkey, (reason) => useless.has(reason))) yield* forgetPasskey;
  else if (result.status._tag === "Unlocked") yield* dropPasskey;

  return result;
});

/** What a renewal that is still to come answers a new link. */
const beforeRenewal = new Set<Reason>(["renewal-due", "stale"]);

/**
 * Links the passkey at hand again after another device's renewal; this device's own carries the new
 * link (`nextKey`). It `waits` while that renewal is still to come; a public computer, which may
 * never renew, doesn't, and keeps no output past this step.
 */
const relink = (stands: Reconciled) =>
  guarded(
    Effect.gen(function* () {
      const atHand = yield* PasskeyAtHand;
      const held = yield* atHand.get;

      if (Option.isNone(held)) return "done" as const;

      if (stands !== "current" && stands !== "card-dropped") return "waits" as const;

      const linked = yield* passkeyWrapper(held.value.credentialId, held.value.prf).pipe(
        Effect.map((added) => (added ? ("linked" as const) : ("done" as const))),
        Effect.catchTags({
          "NotebookKeys.Problem": Effect.fnUntraced(function* (refused) {
            if (isUnanswered(refused.reason)) return yield* refused;

            if (beforeRenewal.has(refused.reason)) return "waits" as const;

            yield* Effect.logWarning("The passkey at hand wasn't linked again", {
              reason: refused.reason,
            });
            yield* atHand.forget;

            return "done" as const;
          }),
        }),
      );

      if (!(yield* Device.PublicComputer)) return linked;
      yield* atHand.forget;

      return linked === "waits" ? "done" : linked;
    }),
  );

/** `relink` right after this device's own removal, so the list read after it shows the link. */
export const relinkAtHand = relink("current");

/** Where a device waits for what only another step, or the student, brings. */
const waiting = new Set<Reconciled>(["unreviewed", "unconfirmed", "keys-missing"]);

/**
 * One round of a device's key upkeep: `reconcile`, whose answer `report` hears, then what follows
 * from it. `count` hears the key state the round left, for a screen that counts the ways in. Answers
 * whether another round has work left that nothing else tells the device about.
 */
export const upkeep = Effect.fn("NotebookKeys.upkeep")(function* (
  /** Hears how the key stands, and why a card the student has doesn't count yet, once that was asked. */
  report: (stands: Reconciled, card?: Option.Option<Reason>) => Effect.Effect<void>,
  count: (
    state: Keys.State,
  ) => Effect.Effect<void, never, CryptoSuite.Service | Ports.DeviceSecrets> = () => Effect.void,
  /** Hears `Keys.State.renewalWaitsUntil` in every round that leaves the device `unconfirmed`. */
  waits: (until: Option.Option<DateTime.Utc>) => Effect.Effect<void> = () => Effect.void,
) {
  const read = yield* Ref.make(Option.none<Keys.State>());

  const stands = yield* reconcile.pipe(
    Effect.provideService(Read, (state) => Ref.set(read, Option.some(state))),
  );

  const before = yield* Ref.get(read);

  // First, so no screen says that entries wait without knowing until when.
  if (stands === "unconfirmed") {
    yield* waits(Option.flatMap(before, (state) => Option.fromNullOr(state.renewalWaitsUntil)));
  }

  yield* report(stands);
  yield* keepServed(stands);

  // Last, so a server that gives no answer here holds up nothing before it.
  const link = yield* relink(stands);

  if (link === "linked") yield* report(stands);
  // Without the newest key the card could only fetch its seal again, which an account may do a few
  // times a day (`Keys.fetchesPerDay`). A press of the student and unlocking still do.
  const word = lacksNewest.has(stands) ? Option.none() : yield* sendWord;

  if (Option.isSome(word)) yield* report(stands, word.value);

  // Until a due renewal is through, the server leaves out links that still open the notebook.
  if (waiting.has(stands)) return true;

  // What this round renewed, linked or sent counts only in a state read after it.
  const last =
    link === "linked" || Option.isSome(word)
      ? Option.none<Keys.State>()
      : Option.filter(before, (state) => !state.renewal);

  const state = Option.isSome(last)
    ? last.value
    : yield* (yield* KeyServer.Service).state.pipe(Effect.catchTags({ ...fromServer }));

  if (!state.renewal) yield* count(state);

  return link === "waits" || Option.exists(word, (why) => Option.exists(why, isUnanswered));
});

/**
 * Sends the student's word on a new card (`cardSaved`) that the server hasn't heard, as when it was
 * busy and the device stayed online. Of one that came too late it only hears whether the card still
 * waits there (`settleCard`). Answers why the card doesn't count yet, if the server was asked.
 */
const sendWord = Effect.gen(function* () {
  if (!Option.exists(yield* pendingCard, isUnheard)) return Option.none();

  return Option.some((yield* settle).card);
});

/** Adds a `prf` wrapper for a new passkey, which is at hand from now on. */
export const addPasskeyWrapper = (credentialId: string, prf: Redacted.Redacted<Uint8Array>) =>
  guarded(
    Effect.andThen(
      passkeyWrapper(credentialId, prf),
      Effect.flatMap(PasskeyAtHand, (atHand) => atHand.hold({ credentialId, prf })),
    ),
  );

/**
 * A passkey's PRF output, from a sign-in or "Mit Passkey". A locked device, or one whose key the
 * account renewed elsewhere, unlocks with it. An up-to-date one adds a wrapper when the output
 * opens none of the passkey's (self-healing, recovery.md section 4), as long as the passkey has
 * fewer than `Keys.wrappersPerPasskey`.
 */
const applyPasskey = Effect.fn("NotebookKeys.usePasskey")(function* (
  credentialId: string,
  prf: Option.Option<Redacted.Redacted<Uint8Array>>,
) {
  return yield* guarded(
    Effect.gen(function* () {
      if (Option.isNone(prf)) {
        return Option.isNone(yield* heldRootKey) ? yield* problem("passkey-no-match") : undefined;
      }

      // Held before anything goes out, so a step the network stopped goes on at the next key
      // step, even before the account's first key exists (`settlePasskey`). The status comes
      // from the server, as an account without a key yet has no wrapper the output could open.
      const output: PasskeyOutput = { credentialId, prf: prf.value };
      yield* holdPasskey(output);
      const settled = yield* settlePasskey(yield* keyStatus, Option.some(output));

      if (Option.isSome(settled.passkey)) return yield* problem(settled.passkey.value);
    }),
  );
});

export const usePasskey = applyPasskey;

/**
 * The passkey that confirmed a sign-in for "Kurz bestätigen" (`usePasskey`). The fresh sign-in is
 * what the step needs, so an unlock it can't give, as a passkey without PRF output on a locked
 * device, leaves the confirmation standing.
 */
export const afterConfirmation = (
  credentialId: string,
  prf: Option.Option<Redacted.Redacted<Uint8Array>>,
) =>
  applyPasskey(credentialId, prf).pipe(
    Effect.catchTags({
      "NotebookKeys.Problem": (refused) =>
        Effect.logInfo("The passkey confirmed but didn't unlock", { reason: refused.reason }),
    }),
  );

/** A new card's text, and whether it counts only once the student typed it back (`confirmCard`). */
export interface NewCard {
  readonly text: Redacted.Redacted;
  readonly readBack: boolean;
  /** An older card opens the notebook until the student has this one. */
  readonly replaces: boolean;
  /** An older one waits for the student's word, whose code they may have on paper. */
  readonly again: boolean;
}

/** What a new card is for: the `first` start, or to sign in too before the account's address goes. */
interface CardFor {
  readonly first?: boolean;
  readonly signsIn?: boolean;
}

/**
 * A new card with a code of its own at every press: one that waits is never handed out again, so what
 * a page and its PDF said about a code stays true. The device holds it once the server took it, and a
 * press that fails leaves the one that waits. After a lost answer the server holds a code nobody saw,
 * which retires when another card counts (ADR 0055).
 */
const makeCard = Effect.fn("NotebookKeys.makeCard")(function* ({
  first = false,
  signsIn = false,
}: CardFor) {
  const { keys, state } = yield* current;
  const code = (yield* RecoveryCode.generate).bytes;

  const last = yield* pendingCard;

  const endsAtSaved = Option.match(last, {
    onNone: () => true,
    onSome: (held) => held.endsAtSaved,
  });

  const card = { code, endsAtSaved, unsaved: true };
  const made = yield* sendNewCard(code, keys, signsIn);
  // An account without a card has none to keep until a read-back, whatever login a restore left it.
  const readBack = made === "staged" && !first;

  yield* writeCard(card, readBack ? "replacing" : "held");

  const older = state.wrappers.filter(({ statement }) => statement.kind === Wrapper.kindByte.code);

  return {
    text: RecoveryCode.text(code),
    readBack,
    replaces: older.length > 0,
    // The last one may have reached only this device, and its slip is as good as the others.
    again:
      Option.isSome(last) || state.staged.length > 0 || older.some(({ confirmed }) => !confirmed),
  } satisfies NewCard;
});

/**
 * `step`, once more after a renewal that is due, which the server wants first. After a password
 * reset the student comes here before the device renewed by itself.
 */
const afterRenewal = <A, E, R>(step: Effect.Effect<A, E, R>) =>
  Effect.catchIf(step, isStale, () => Effect.andThen(renewFirst, step));

const isStale = (error: unknown): error is Problem => isProblem(error) && error.reason === "stale";

const newCard = (card: CardFor) => afterRenewal(guarded(makeCard(card)));

/**
 * "Notfallkarte erstellen" on "Geräte und Schlüssel". The new card opens the notebook beside the old
 * one until the student has it (`cardSaved`). Where the old one signs in, the server only stages the
 * new one, and the old one alone works until the student typed the new one back (`confirmCard`).
 */
export const replaceCard = newCard({});

/**
 * The new card of an email account whose address is about to go: the old one only opens the
 * notebook, and this one signs in too once the student typed it back (`confirmCard`). Until then the
 * old one and the address stay as they are.
 */
export const replaceCardToSignIn = newCard({ signsIn: true });

/** The first start's card, for an account whose card, if any, nobody confirmed. */
export const firstCard = newCard({ first: true });

const sendNewCard = Effect.fn("NotebookKeys.sendNewCard")(function* (
  code: Redacted.Redacted<Uint8Array>,
  keys: AccountKey.Keys,
  signsIn = false,
) {
  const id = yield* cardId(code, keys.accountId);
  const wrapper = yield* wrap("code", code, keys, { place: "card", id });

  return yield* (yield* KeyServer.Service)
    .newCard(wrapper, yield* cardLogin(code), signsIn)
    .pipe(Effect.catchTags(refusedCard));
});

/**
 * The read-back of a card from `replaceCard`: the server makes it the account's card, retires the
 * old one and signs out the other devices. A failure, offline too, changes nothing there. After a
 * lost answer the device may have settled the card already, and the typed one confirms unchanged.
 */
export const confirmCard = (typed: string) =>
  afterRenewal(
    guarded(
      Effect.gen(function* () {
        const server = yield* KeyServer.Service;
        const code = yield* typedCard(typed);
        const held = yield* pendingCard;

        if (Option.isSome(held) && !sameCard(held.value.code, code)) {
          return yield* problem("not-this-card");
        }

        // The server holds the card as it waits, so a device behind a renewal elsewhere reads it back
        // without the newest key; only staging it again needs that.
        const id = yield* cardId(code, yield* accountId);

        // The student typed it back, so after a lost answer no step shows it again.
        if (Option.isSome(held)) {
          yield* writeCard(
            { ...held.value, unsaved: false },
            held.value.replacing ? "replacing" : "held",
          );
        }

        const login = yield* cardLogin(code);
        const confirm = server.confirmCard(login);

        // A staged card moves along when "Kurz bestätigen" replaces its session. Where the server
        // lost it all the same, as with a session that ended, a fresh session stages it again, so
        // the code the student wrote down still counts.
        const stagedAgain = Effect.gen(function* () {
          const { keys } = yield* current;
          const wrapper = yield* wrap("code", code, keys, { place: "card", id });

          // The student typed back a card that signs in, so it is staged as one here too.
          yield* server.newCard(wrapper, login, true);
          yield* confirm;
        });

        yield* confirm.pipe(
          Effect.catchTags({
            "Keys.Invalid": (refused) =>
              refused.reason === "unstaged" &&
              Option.exists(held, (each) => each.replacing || each.late)
                ? stagedAgain
                : Effect.fail(refused),
          }),
          Effect.catchTags({
            ...fromServer,
            "Keys.Stale": () => Effect.fail(problem("stale")),
            // A sign-in older than `Keys.freshSignInMinutes` stages nothing: "Notfallkarte erstellen" confirms first.
            "Keys.NotFresh": () => Effect.fail(problem("not-staged")),
            "Keys.Invalid": ({ reason }) =>
              Effect.fail(problem(reason === "unstaged" ? "not-staged" : "retired")),
          }),
        );

        yield* dropCard(code);
      }),
    ),
  );

const cardId = Effect.fn("NotebookKeys.cardId")(function* (
  code: Redacted.Redacted<Uint8Array>,
  account: string,
) {
  const derived = yield* Effect.orDie(Wrapper.derive("code", code, account));

  return `card-${Hex.encode(derived.publicKey.slice(0, 16))}`;
});

/**
 * How the server holds the card: as the account's (`confirmed`), as one that opens the notebook and
 * waits for the student's word (`waiting`), `staged` for its read-back, or not at all (`none`).
 */
const onServer = Effect.fn("NotebookKeys.onServer")(function* (
  code: Redacted.Redacted<Uint8Array>,
  state: Keys.State,
) {
  const derived = yield* Effect.orDie(Wrapper.derive("code", code, yield* accountId));

  const isCard = (statement: Wrapper.Statement) =>
    statement.kind === Wrapper.kindByte.code && sameBytes(statement.publicKey, derived.publicKey);

  const listed = state.wrappers.find(({ statement }) => isCard(statement));

  if (listed !== undefined) return listed.confirmed ? "confirmed" : "waiting";

  return state.staged.some(isCard) ? "staged" : "none";
});

const isListed = (held: Effect.Success<ReturnType<typeof onServer>>) =>
  held === "confirmed" || held === "waiting";

/**
 * Brings the server up to date with a card the device holds: that it exists, and once the student
 * has it (not `unsaved`), that it counts. One the student has before the server heard of it counts at
 * once (`KeyStore.addWrapper`), unless another does. Its id follows from the card, so one sent twice
 * is stored once. Answers whether it counts now or waits for the student's word.
 */
const sendCard = Effect.fn("NotebookKeys.sendCard")(function* (
  { code, unsaved }: Pick<CardIn, "code" | "unsaved">,
  keys: AccountKey.Keys,
  state: Keys.State,
) {
  const held = yield* onServer(code, state);

  if (held === "confirmed") return "counts" as const;

  if (unsaved) {
    if (held === "none") yield* sendNewCard(code, keys);

    return "waits" as const;
  }

  // The student said that they have it when the server couldn't hear them, and another card counts by
  // now. That one may be the newer slip, so this one only waits beside it, or staged where it would
  // take over the sign-in: only the read-back does that (`confirmCard`).
  const another = state.wrappers.some(
    (each) => each.confirmed && each.statement.kind === Wrapper.kindByte.code,
  );

  if (another && (held === "none" || held === "staged")) {
    if (held === "none") yield* sendNewCard(code, keys);

    return "waits" as const;
  }

  const login = yield* cardLogin(code);

  if (held !== "none") {
    const server = yield* KeyServer.Service;

    yield* server.confirmCard(login).pipe(
      Effect.catchTags(refusedCard),
      Effect.catchTags({
        // Once it counts, no card waits by this login any more, as when the word arrived twice or
        // another device sent it first.
        "NotebookKeys.Problem": Effect.fnUntraced(function* (refused) {
          if (refused.reason !== "not-staged") return yield* refused;
          const now = yield* server.state.pipe(Effect.catchTags({ ...fromServer }));

          if ((yield* onServer(code, now)) !== "confirmed") return yield* refused;
        }),
      }),
    );

    return "counts" as const;
  }

  const id = yield* cardId(code, keys.accountId);

  yield* addCard(yield* wrap("code", code, keys, { place: "card", id }), login);

  return "counts" as const;
});

/** The student has the card, which the server hears unless it knows. */
const counts = (code: Redacted.Redacted<Uint8Array>) =>
  Effect.flatMap(current, ({ keys, state }) => sendCard({ code, unsaved: false }, keys, state));

/**
 * Whoever types a card's code has it, so one that waits counts from now on. The code did its work
 * already, so a server that doesn't take the word leaves the card waiting. Answers why it didn't.
 */
const typedCounts = (code: Redacted.Redacted<Uint8Array>) =>
  counts(code).pipe(
    Effect.as(Option.none<Reason>()),
    Effect.catchTags({
      "NotebookKeys.Problem": ({ reason }) =>
        Effect.as(
          Effect.logInfo("The typed card doesn't count yet", { reason }),
          Option.some(reason),
        ),
    }),
  );

/**
 * A Notfallkarte this device still has work for, kept as `pending-card` across restarts: a new
 * account's card the student hasn't saved (`unsaved`), which the card step shows, or any card
 * whose wrapper the server hasn't confirmed, such as one typed to sign in on the account's first
 * own device.
 */
export interface PendingCard {
  readonly code: Redacted.Redacted<Uint8Array>;
  readonly text: Redacted.Redacted;
  /**
   * The card step ends at "Ich habe ihn aufgeschrieben", with no passkey offer and no read-back:
   * the account signed up with a passkey, or the card is a new one from "Notfallkarte erstellen".
   */
  readonly endsAtSaved: boolean;
  readonly unsaved: boolean;
  /**
   * A new card the server holds only staged for its read-back, on the page that made it. No step
   * shows it.
   */
  readonly replacing: boolean;
  /**
   * The student said that they have the card, and only later the server answered that another one was
   * confirmed first. The card step says so until the student read it (`leaveCard`).
   */
  readonly replaced: boolean;
  /**
   * The student said that they have the card when their sign-in was too old for it to count. It counts
   * once they say so again, with the code in view (`cardSaved`).
   */
  readonly late: boolean;
  /**
   * The student typed the code on this public computer, which proves that they have the card. So the
   * word stands until a fresh sign-in, as nothing else may be there for a renewal to go to.
   */
  readonly typed: boolean;
}

/** Whether the student has the card, and the server hasn't heard so yet. */
export const isUnheard = (card: PendingCard) => !card.unsaved && !card.replacing && !card.replaced;

/** Said on "Geräte und Schlüssel" and above the tabs of a card whose word the server hasn't taken. */
export const unconfirmedCard = "Deine neue Notfallkarte ist noch nicht bestätigt.";

/** Whether the card step shows the card: the student hasn't saved it yet, or another one counts. */
export const inCardStep = (card: PendingCard) => card.replaced || (card.unsaved && !card.replacing);

/** A card the device takes in; its text follows from the code. */
export type CardIn = Omit<PendingCard, "text" | "replacing" | "replaced" | "late" | "typed">;

const codeLength = 16;
const endsAtSavedFlag = 1;
const unsavedFlag = 2;
const replacingFlag = 4;
const replacedFlag = 8;
const lateFlag = 16;
const typedFlag = 32;

// `pending-card` holds the card's 16 bytes and a byte of flags.
export const pendingCard = Effect.map(
  Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.get("pending-card")),
  Option.flatMap((bytes) => {
    const flags = bytes[codeLength];

    if (bytes.length !== codeLength + 1 || flags === undefined) return Option.none();
    const code = Redacted.make(bytes.slice(0, codeLength));

    return Option.some<PendingCard>({
      code,
      text: RecoveryCode.text(code),
      endsAtSaved: (flags & endsAtSavedFlag) !== 0,
      unsaved: (flags & unsavedFlag) !== 0,
      replacing: (flags & replacingFlag) !== 0,
      replaced: (flags & replacedFlag) !== 0,
      late: (flags & lateFlag) !== 0,
      typed: (flags & typedFlag) !== 0,
    });
  }),
);

const writeCard = (
  card: CardIn,
  as: "held" | "replacing" | "replaced" | "late" | "typed" = "held",
) =>
  Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
    secrets.set(
      "pending-card",
      new Uint8Array([
        ...Redacted.value(card.code),
        (card.endsAtSaved ? endsAtSavedFlag : 0) |
          (card.unsaved ? unsavedFlag : 0) |
          (as === "replacing" ? replacingFlag : 0) |
          (as === "replaced" ? replacedFlag : 0) |
          (as === "late" ? lateFlag : 0) |
          (as === "typed" ? typedFlag : 0),
      ]),
    ),
  );

/**
 * Keeps a card whose word came when the sign-in was too old. The student says it again with the code
 * in view (`PendingCard.late`), unless they typed the code (`PendingCard.typed`).
 */
const tooLate = (card: PendingCard) => writeCard(card, card.typed ? "typed" : "late");

/**
 * A new sign-in ends the word on a card that the server hasn't heard yet, as a press without a
 * connection. It was given under the last sign-in, so it takes another press (`tooLate`).
 */
export const endWord = Effect.flatMap(
  pendingCard,
  Option.match({
    onNone: () => Effect.void,
    onSome: (card) => (isUnheard(card) ? tooLate(card) : Effect.void),
  }),
);

/**
 * Takes a card into the device's key state. The same card again stays unsaved if it was, so the
 * read-back's sign-in doesn't end the card step. A sign-up writes it before the device keeps the
 * session. The device holds one card, and another one there stays, as its student hasn't heard yet how
 * it ends (`answered`).
 */
export const holdCard = Effect.fn("NotebookKeys.holdCard")(function* (card: CardIn) {
  const held = yield* pendingCard;

  if (Option.exists(held, (each) => !sameCard(each.code, card.code))) return;

  yield* writeCard({
    code: card.code,
    endsAtSaved: card.endsAtSaved || Option.exists(held, (same) => same.endsAtSaved),
    unsaved: card.unsaved || Option.exists(held, (same) => same.unsaved),
  });
});

/** Forgets the card, unless another one took its place meanwhile. */
const dropCard = (code: Redacted.Redacted<Uint8Array>) =>
  Effect.flatMap(pendingCard, (held) =>
    Option.exists(held, (each) => sameCard(each.code, code))
      ? Effect.flatMap(Ports.DeviceSecrets, (secrets) => secrets.remove("pending-card"))
      : Effect.void,
  );

/** Takes back the card of a sign-in whose session this device didn't keep. */
export const withdrawCard = dropCard;

/** "Weiter" after the card step said that the server retired the card. It ends no other one. */
export const leaveCard = (code: Redacted.Redacted<Uint8Array>) =>
  guarded(
    Effect.flatMap(pendingCard, (held) =>
      Option.exists(held, (each) => each.replaced) ? dropCard(code) : Effect.void,
    ),
  );

/**
 * What an answer about the held card means for it, and the only place that ends one while the student
 * is signed in: a card that counts is done, and one the server retired says so on the card step. What
 * the device found by itself ends none. A card that opens nothing here may be one the server never got.
 */
const answered = Effect.fn("NotebookKeys.answered")(function* (
  card: PendingCard,
  answer: "counts" | "waits" | Reason,
) {
  if (answer === "retired") return yield* writeCard(card, "replaced");

  // The card step ends by a press. A late card is done once the student confirmed it on another device.
  if (card.unsaved) return;

  if (answer === "counts") return yield* dropCard(card.code);

  if (card.late) return;

  // The student says so again, with the code in view.
  if (answer === "waits" || answer === "not-fresh") yield* tooLate(card);
});

/**
 * Opens the newest key with the held card. A waiting card tries at every start of the app, and an
 * account fetches few seals a day (`Keys.fetchesPerDay`), so the device asks for this one's only once
 * the server lists the card.
 */
const openWith = Effect.fn("NotebookKeys.openWith")(function* (
  code: Redacted.Redacted<Uint8Array>,
) {
  const state = yield* (yield* KeyServer.Service).state.pipe(Effect.catchTags({ ...fromServer }));

  if (!isListed(yield* onServer(code, state))) return yield* problem("no-match");

  yield* recoverWith("code", code, Keys.RecoveryCode.make({}));
});

/** Whether two codes are the same card. */
export const sameCard = (a: Redacted.Redacted<Uint8Array>, b: Redacted.Redacted<Uint8Array>) =>
  sameBytes(Redacted.value(a), Redacted.value(b));

/** Where the device stands after `settle`, and why its pending card isn't working yet, if not. */
export interface Settled {
  readonly status: Status;
  readonly card: Option.Option<Reason>;
  /** Why a passkey's wrapper that waits here (`pending-passkey`) didn't go out yet. */
  readonly passkey: Option.Option<Reason>;
}

type CardSettled = Omit<Settled, "passkey">;

/**
 * Puts the pending card to work at `now`: an unlocked device sends its wrapper, a locked one opens
 * the notebook with it, and so does one whose key the account renewed elsewhere. The device keeps
 * the card until that worked and the student saved it.
 */
const settleCard = Effect.fn("NotebookKeys.settleCard")(function* (now: Status, card: PendingCard) {
  // The server hears that the card exists, and only on the student's word that it counts.
  const unsaid = card.unsaved || card.late;
  const open = openWith(card.code);

  // A card that doesn't open the renewed key waits, and goes out after the renewal.
  const openNewest = open.pipe(
    Effect.catchTags({
      "NotebookKeys.Problem": (refused) =>
        Effect.fail(refused.reason === "no-match" ? problem("renewal-due") : refused),
    }),
  );

  const settled = (status: Status, reason = Option.none<Reason>()): CardSettled => ({
    status,
    card: reason,
  });

  const refusal = (refused: Problem) => Effect.succeedSome(refused.reason);

  // Only the student ends this one.
  if (card.replaced) return settled(now);

  // A staged card waits for its read-back. The server listing it means that the read-back's answer
  // was lost: then the card is done here. Offline the check runs again once the device is back.
  if (card.replacing) {
    if (now._tag !== "Unlocked") return settled(now);

    const checked = yield* Effect.flatMap(current, ({ state }) => onServer(card.code, state)).pipe(
      Effect.flatMap((held) => (isListed(held) ? writeCard(card) : Effect.void)),
      Effect.as(Option.none<Reason>()),
      Effect.catchTags({ "NotebookKeys.Problem": refusal }),
    );

    return settled(now, checked);
  }

  switch (now._tag) {
    case "Unlocked": {
      const answer = yield* Effect.flatMap(current, ({ keys, state }) =>
        sendCard({ code: card.code, unsaved: unsaid }, keys, state),
      ).pipe(
        // Behind a renewal elsewhere, the card opens the newest key first, and then counts.
        Effect.catchTags({
          "NotebookKeys.Problem": orRecover(
            unsaid
              ? Effect.as(openNewest, "waits" as const)
              : Effect.andThen(openNewest, counts(card.code)),
          ),
        }),
        Effect.catchTags({ "NotebookKeys.Problem": ({ reason }) => Effect.succeed(reason) }),
      );

      yield* answered(card, answer);

      return settled(
        now,
        answer === "counts" || answer === "waits" ? Option.none() : Option.some(answer),
      );
    }

    case "Locked": {
      const refused = yield* open.pipe(
        Effect.as(Option.none<Reason>()),
        Effect.catchTags({ "NotebookKeys.Problem": refusal }),
      );

      // It goes out, or the server ends it, once the notebook is open here.
      if (Option.isSome(refused)) return settled(now, refused);

      if (!unsaid) {
        const word = yield* typedCounts(card.code);
        yield* answered(
          card,
          Option.getOrElse(word, () => "counts" as const),
        );
      }

      return settled(Status.Unlocked());
    }

    case "Unanswered":
      return settled(now, Option.some(now.why));
    case "NotHere":
      // A waiting card starts a key even here (`keyStatus`), so none reaches this.
      return settled(now);
  }
});

const settleNow = Effect.gen(function* () {
  const passkey = yield* waitingPasskey;
  const now = yield* keyStatus;
  const card = yield* pendingCard;

  const settled = Option.isNone(card)
    ? ({ status: now, card: Option.none() } satisfies CardSettled)
    : yield* settleCard(now, card.value);

  // The card opened the notebook, which forgot the passkey (`recoverWith`).
  const byCard = now._tag === "Locked" && settled.status._tag === "Unlocked";

  return {
    ...settled,
    ...(yield* settlePasskey(settled.status, byCard ? Option.none() : passkey)),
  } satisfies Settled;
});

/**
 * The one step every caller takes to bring the device's key state forward, under `Guard`: the key
 * first (`keyStatus`, which makes or resends a first key), then the pending card. A failure leaves
 * both where they were, for the next step to take again.
 */
export const settle = guarded(settleNow);

/** Whether the device holds this card, and not another one. */
export const holds = (code: Redacted.Redacted<Uint8Array>) =>
  Effect.map(
    pendingCard,
    Option.exists((held) => sameCard(held.code, code)),
  );

/**
 * Takes in the card of a sign-in (`holdCard`) and settles at once. Where another card stays, this one
 * opens the notebook as on the unlock page, and `card` says why it couldn't.
 */
export const takeCard = (card: CardIn) =>
  guarded(
    Effect.gen(function* () {
      yield* holdCard(card);

      const refused = (yield* holds(card.code))
        ? Option.none<Reason>()
        : yield* unlockWith(card.code).pipe(
            Effect.as(Option.none<Reason>()),
            Effect.catchTags({
              "NotebookKeys.Problem": ({ reason }) => Effect.succeedSome(reason),
            }),
          );

      const settled = yield* settleNow;

      return { ...settled, card: Option.orElse(refused, () => settled.card) } satisfies Settled;
    }),
  );

/**
 * The student has the card with the code `text`, which their page showed: the card step ends, and the
 * card counts once the server heard so, which may be later (`settle`) or take another press (`tooLate`).
 * Another page may have made a newer card meanwhile, which nobody said they have, and only a read-back
 * confirms a `replacing` one: neither counts by this.
 */
export const cardSaved = (text: Redacted.Redacted) =>
  guarded(
    Effect.gen(function* () {
      const held = yield* pendingCard;
      const code = yield* typedCard(Redacted.value(text));

      if (Option.isSome(held) && !held.value.replacing && sameCard(held.value.code, code)) {
        yield* writeCard({ ...held.value, unsaved: false });

        return yield* Effect.asVoid(settleNow);
      }

      const { state } = yield* current;

      if ((yield* onServer(code, state)) !== "confirmed") return yield* problem("not-staged");
    }),
  );

/**
 * What follows "Ich habe ihn aufgeschrieben". An account with a passkey is done; one without is
 * offered a passkey, then types the code back once (D97 Q7). A public computer skips the offer: the
 * card is the key's only way back once the tab is gone, so the student types it back right away.
 */
export const afterSaved = (card: PendingCard, publicComputer: boolean) =>
  card.endsAtSaved
    ? ("done" as const)
    : publicComputer
      ? ("read-back" as const)
      : ("passkey" as const);

/** One way back into the notebook, as "Geräte und Schlüssel" counts it. */
export interface Method {
  readonly kind: Wrapper.Kind;
  readonly thisDevice: boolean;
  /** The server's claim of when it stored the method, for display only. */
  readonly since: DateTime.Utc;
}

/**
 * What opens the notebook: a card or a passkey, which is what "Abgesichert" means, only devices, or
 * this device alone. Another device alone secures nothing: it may be an installation that is gone,
 * and a phone and a laptop in one bag get lost together.
 */
export type SecuredBy = "card-or-passkey" | "devices" | "this-device";

export interface Summary {
  readonly securedBy: SecuredBy;
  readonly methods: ReadonlyArray<Method>;
}

/** Said on "Geräte und Schlüssel" and in Profil where no card and no passkey opens the notebook. */
export const onlyDevicesOpen =
  "Nur deine Geräte öffnen dein Notizbuch. Verlierst du sie alle, sind deine Einträge weg.";

/**
 * The ways "Kurz bestätigen" offers of those the account has. A card the student hasn't confirmed is
 * offered only as the one way there is, as right after a sign-up with it. Without the server's word
 * on it, it counts as unconfirmed.
 */
export const waysToConfirm = Effect.fn("NotebookKeys.waysToConfirm")(function* (
  ways: AuthApi.WaysIn,
) {
  if (!ways.card || !(ways.passkey || ways.password)) return ways;

  return yield* (yield* KeyServer.Service).state.pipe(
    Effect.map(({ wrappers }) => ({ ...ways, card: WaysIn.cardCounts(wrappers) })),
    Effect.orElseSucceed(() => ({ ...ways, card: false })),
  );
});

/** Whether the account holds a Notfallkarte that counts. */
export const holdsCard = (summary: Summary) =>
  summary.methods.some((method) => method.kind === "code");

/** Whether a passkey opens the notebook. */
export const opensWithPasskey = (summary: Summary) =>
  summary.methods.some((method) => method.kind === "prf");

/**
 * Whether a passkey or a card the student confirmed opens the notebook, as `summary` counts them. Other
 * devices don't count: the student may not have them any more.
 */
export const opensOnNewDevice = Effect.fn("NotebookKeys.opensOnNewDevice")(function* (
  state: Keys.State,
) {
  const newest = state.records.at(-1);

  if (newest === undefined) return false;

  for (const { statement, confirmed } of state.opening) {
    if (statement.kind === Wrapper.kindByte.device || !confirmed) continue;

    if (yield* Effect.orElseSucceed(Wrapper.verify(statement, newest), () => false)) return true;
  }

  return false;
});

const kinds: ReadonlyArray<Wrapper.Kind> = ["device", "prf", "code"];

/**
 * What the server holds now, so a method lost in a restore shows as missing. Only methods the
 * newest generation endorses count, so the server can't make the notebook look safer than it is,
 * and a card the student hasn't confirmed doesn't count either.
 */
export const summary = Effect.gen(function* () {
  const { keys, state } = yield* current;
  const newest = state.records.at(-1);
  const seed = yield* heldSeed;

  const ownDevice = Option.isSome(seed)
    ? Option.some(
        (yield* Effect.orDie(Wrapper.derive("device", seed.value, keys.accountId))).publicKey,
      )
    : Option.none<Uint8Array>();

  const methods: Array<Method> = [];

  for (const { statement, createdAt, confirmed } of state.opening) {
    const kind = kinds.find((each) => Wrapper.kindByte[each] === statement.kind);

    const endorsed =
      newest !== undefined &&
      (yield* Wrapper.verify(statement, newest).pipe(
        Effect.catchTags({
          "E2ee.Malformed": () => Effect.succeed(false),
          "E2ee.Unsupported": () => Effect.succeed(false),
        }),
      ));

    if (kind === undefined || !endorsed || !confirmed) continue;

    const thisDevice = Option.exists(ownDevice, (own) => sameBytes(own, statement.publicKey));

    methods.push({ kind, thisDevice, since: createdAt });
  }

  const securedBy: SecuredBy = methods.some((each) => each.kind !== "device")
    ? "card-or-passkey"
    : methods.some((each) => !each.thisDevice)
      ? "devices"
      : "this-device";

  return { securedBy, methods } satisfies Summary;
});

/**
 * What signing out does to the notebook, which goes with this device's key: `kept` when a passkey or
 * a confirmed card opens it, `devices` when only other devices do, `lost` when nothing does, and
 * `unknown` while the server can't say. Another device may be an installation that is gone, or sign
 * out at the same moment. The rest is a card that waits on a locked device (`cardAtSignOut`).
 */
export type AtSignOut =
  | "kept"
  | "devices"
  | "lost"
  | "code"
  | "card-waits"
  | "login-waits"
  | "unknown";

/**
 * The server may never have got the card. `code`: the student hasn't said they have it yet. One they
 * have opens nothing until it goes out from here, and `login-waits` signs in to the account already.
 */
const cardAtSignOut = (card: PendingCard): AtSignOut =>
  card.unsaved ? "code" : card.endsAtSaved ? "card-waits" : "login-waits";

/**
 * A device without the key loses nothing, unless a card waits there, or its first key does as
 * `pending-key` (the server may hold it). The server derives a demo account's key again at every sign-in.
 */
export const atSignOut = Effect.gen(function* () {
  if (yield* demoSignIn) return "kept" as const;

  if (Option.isNone(yield* heldRootKey)) {
    const card = Option.filter(yield* pendingCard, (held) => !held.replaced);

    if (Option.isSome(card)) return cardAtSignOut(card.value);

    return Option.isSome(yield* heldPending) ? ("unknown" as const) : ("kept" as const);
  }

  return yield* summary.pipe(
    Effect.map(({ securedBy }): AtSignOut =>
      securedBy === "card-or-passkey" ? "kept" : securedBy === "devices" ? "devices" : "lost",
    ),
    Effect.catchTags({ "NotebookKeys.Problem": () => Effect.succeed<AtSignOut>("unknown") }),
  );
});

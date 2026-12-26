import { useAtomSet } from "@effect/atom-react";
import type { WaysIn as Api } from "@stu/api/WaysIn";
import { DeviceName, Notebook } from "@stu/core";
import { DeviceDatabase, DeviceSchema, Ports, SyncClient, SyncQuery } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { ApiProtocol } from "../../infra/api/ApiProtocol.ts";
import { thisDeviceName } from "../../infra/device/this-device.ts";
import { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Schema as Tables } from "../../infra/sqlite/Schema.ts";
import { AccountState } from "../account/AccountState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NewPasswordWait } from "../keys/NewPasswordWait.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { AddressRemoval } from "./AddressRemoval.ts";
import { LateCard } from "./LateCard.ts";
import { WaysIn } from "./WaysIn.ts";
import { WaysInServer } from "./WaysInServer.ts";

// "Geräte und Schlüssel" as atoms for its screens, on the account's key runtime, and the step that
// names this device in the notebook so the student's other devices can tell it apart.

export * as WaysInState from "./WaysInState.ts";

/** `WaysInServer` over HTTP, with the token of the engine's session at each call. */
const waysInServer = WaysInServer.layer.pipe(
  Layer.provide(
    Layer.unwrap(Effect.map(Ports.Session, (session) => ApiProtocol.authenticated(session.token))),
  ),
);

const { runtime } = KeysState;

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  name: DeviceSchema.decodeView(DeviceName.Row),
};

/** The names the devices wrote, by row id (`DeviceName.idOf`), and the notebook for this one's. */
interface Stored {
  readonly names: ReadonlyMap<string, string>;
  readonly notebook: Option.Option<Notebook.Id>;
}

const read = Effect.gen(function* () {
  const db = yield* DeviceDatabase.make;
  const names = yield* Effect.flatMap(db.select().from(Tables.DeviceName), decode.name);
  const notebooks = yield* Effect.flatMap(db.select().from(Tables.Notebook), decode.notebook);

  // An account at two schools has two notebooks; every device names itself in the same one.
  const [first] = notebooks.map((row) => row.id).sort();

  return {
    names: new Map(names.map((row) => [row.id, row.name])),
    notebook: Option.map(Option.fromNullishOr(first), (id) => Notebook.Id.make(id)),
  } satisfies Stored;
}).pipe(Effect.catchTags({ SchemaError: Effect.die }));

/** `Stored`, again whenever a name or a notebook arrives, as after a first sign-in's pull. */
const stored = Atom.family((accountId: string) =>
  SyncQuery.family(
    runtime(accountId),
    SyncQuery.read({ tables: [Notebook.Row, DeviceName.Row], run: () => read }),
  )(),
);

const atHand = Effect.flatMap(NotebookKeys.PasskeyAtHand, (passkey) => passkey.get).pipe(
  Effect.map(Option.map(({ credentialId }) => credentialId)),
);

/**
 * Every way in as the server lists it, read after this device sent its own wrapper, so a renewal
 * built from the list keeps it, as after "Kurz bestätigen" replaced its session (`devicesOnly`
 * where the notebook is locked or behind here). It reads again when the device comes back online,
 * so a removal whose answer was lost shows what happened, and when the key status changes.
 */
export const listed = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) => {
    get(KeysState.connected(accountId));
    // Again once the notebook opens here, as after a passkey sign-in, which unlocks a moment later,
    // and once a device that was behind caught up.
    get(KeysState.status(accountId));
    get(KeysState.reconciled(accountId));

    return Effect.gen(function* () {
      const devicesOnly = yield* NotebookKeys.ownWrapperNow.pipe(
        Effect.as(false),
        Effect.catchTags({
          "NotebookKeys.Problem": (problem) =>
            problem.reason === "locked" || problem.reason === "stale"
              ? Effect.succeed(true)
              : Effect.fail(problem),
        }),
      );

      const list = yield* Effect.flatMap(WaysInServer.Service, (server) => server.list);

      return { list, at: yield* DateTime.now, devicesOnly, atHand: yield* atHand };
    }).pipe(Effect.provide(waysInServer));
  }),
);

/** `AddressRemoval.left` at the press, for "E-Mail-Adresse entfernen". */
export const withoutAddress = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    AddressRemoval.left.pipe(
      KeysState.mayRenew(accountId, get),
      Effect.provide(waysInServer),
      Effect.ensuring(Effect.sync(() => get.registry.refresh(KeysState.reconciled(accountId)))),
    ),
  ),
);

/** `LateCard.again` after "Kurz bestätigen", which the page's next try needs to hear about. */
export const lateCard = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()((_, get) =>
    LateCard.again.pipe(
      Effect.provide(waysInServer),
      Effect.ensuring(
        Effect.sync(() => {
          get.registry.refresh(KeysState.status(accountId));
          get.registry.refresh(KeysState.reconciled(accountId));
        }),
      ),
    ),
  ),
);

/** One read of the list and its rows, named by what each device wrote. */
export interface Shown extends WaysIn.Listed {
  readonly list: Api.List;
  /** When the server answered. */
  readonly at: DateTime.Utc;
  /** The credential of the passkey at hand, which links itself again (`PasskeyAtHand`). */
  readonly atHand: Option.Option<string>;
}

/** The ways in as rows (`WaysIn.rows`), this device first. */
export const shown = Atom.family((accountId: string) =>
  Atom.make((get) => {
    const names = Option.match(AsyncResult.value(get(stored(accountId))), {
      onNone: () => new Map<string, string>(),
      onSome: (found) => found.names,
    });

    const byName: WaysIn.Names = {
      here: thisDeviceName(),
      bySession: (session) => Option.fromNullishOr(names.get(DeviceName.idOf(session))),
    };

    return AsyncResult.map(get(listed(accountId)), ({ list, at, devicesOnly, atHand }): Shown => ({
      list,
      rows: WaysIn.rows(list, byName, at, devicesOnly),
      devicesOnly,
      atHand,
      takesNew: !list.keys.renewal,
      at,
    }));
  }),
);

/** The notices about a passkey the student put away on this device (`WaysIn.PasskeyNotice`). */
const seenNotices = Atom.family((accountId: string) =>
  Atom.kvs({
    runtime: Atom.runtime(
      KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId))),
    ),
    key: "passkey-notices-seen",
    schema: Schema.Array(Schema.String),
    defaultValue: () => [],
    mode: "async",
  }),
);

/**
 * The list for the notice above the tabs and the Übersicht's warning. It asks the server for it only
 * when the last key round counted something to say: no passkey and no card opens the notebook, or a
 * passkey waits for its use. Not while `OnboardingGate` shows the first start, which offers the
 * Notfallkarte itself, and not for a demo account, whose notebook the server opens on every device.
 */
const noticed = Atom.family((accountId: string) =>
  Atom.make((get) =>
    (get(KeysState.onlyDevices) || get(KeysState.droppedLink)) &&
    !get(AccountState.current).pipe(
      AsyncResult.value,
      Option.flatten,
      Option.exists((signed) => signed.demo),
    ) &&
    AsyncResult.match(get(OnboardingState.reading(accountId)), {
      onInitial: () => false,
      onFailure: () => true,
      onSuccess: ({ value }) => Onboarding.next(value) === "done",
    })
      ? AsyncResult.value(get(shown(accountId)))
      : Option.none(),
  ),
);

/** `WaysIn.passkeyNotice` above the tabs, as after a renewal left the passkey out (ADR 0043). */
export const passkeyNotice = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.flatMap(get(noticed(accountId)), (now) =>
      WaysIn.passkeyNotice(now, AsyncResult.value(get(seenNotices(accountId)))),
    ),
  ),
);

/** "Später": puts the notice `key` names away for good on this device. */
export const usePutAway = (accountId: string) => {
  const set = useAtomSet(seenNotices(accountId));

  return (key: string) =>
    set((seen) => [...Option.getOrElse(AsyncResult.value(seen), () => []), key]);
};

/**
 * Why new entries wait for "Kurz bestätigen" here (`NewPasswordWait.renewal`), and whether only the
 * passkey helps, as a public computer has no key a new session could add. `None` while nothing waits
 * and until the device knows what to say.
 */
export const unconfirmed = Atom.family((accountId: string) =>
  Atom.make((get) => {
    if (get(KeysState.stands) !== "unconfirmed") return Option.none();
    const until = get(KeysState.renewalWaitsUntil);
    const publicComputer = get(AccountState.keepsNothing);

    const storage = AsyncResult.flatMap(publicComputer, (each) =>
      get(StoragePersistence.state(each)),
    );

    return Option.map(
      Option.all([AsyncResult.value(storage), get(DeviceStatus.today(accountId))]),
      ([state, today]) => ({
        why: NewPasswordWait.renewal({ until, today, keeps: state !== "memory only" }),
        byPasskey: Option.isSome(until) || Option.contains(AsyncResult.value(publicComputer), true),
      }),
    );
  }),
);

/** Where "Kurz bestätigen" comes first, and the page says so itself (`ConfirmWaysIn`). */
export const confirmsFirst = new Set<NotebookKeys.Reconciled>(["unreviewed", "unconfirmed"]);

/**
 * Whether the Übersicht warns that this browser may delete the notebook: nothing else opens it, as
 * after the student skipped the Notfallkarte. Not beside `passkeyNotice`, which says it too.
 */
export const browserWarns = Atom.family((accountId: string) =>
  Atom.make(
    (get) =>
      get(KeysState.risk) === "browser" &&
      Option.exists(get(noticed(accountId)), WaysIn.opensOnlyHere) &&
      Option.isNone(get(passkeyNotice(accountId))),
  ),
);

/**
 * Whether the screens offer a new card or passkey: not before the review after a restore, nor while
 * another renewal is due (`WaysIn.Listed.takesNew`). A list that didn't load hides nothing.
 */
export const takesNew = Atom.family((accountId: string) =>
  Atom.make(
    (get) =>
      !confirmsFirst.has(get(KeysState.stands)) &&
      Option.match(AsyncResult.value(get(shown(accountId))), {
        onNone: () => true,
        onSome: (listed) => listed.takesNew,
      }),
  ),
);

/**
 * Why no screen offers a new card or passkey, outside a review, whose page says it itself: this
 * device lacks a notebook key or is a public computer, which may never renew, so only another one
 * can (`elsewhere`), or its own renewal isn't through yet (`renewal-due`).
 */
export const whyNotNew = Atom.family((accountId: string) =>
  Atom.make((get) => {
    const stands = get(KeysState.stands);

    if (get(takesNew(accountId)) || confirmsFirst.has(stands)) return Option.none();
    const publicComputer = AsyncResult.getOrElse(get(AccountState.keepsNothing), () => false);

    return Option.some(
      stands === "keys-missing" || publicComputer
        ? ("elsewhere" as const)
        : ("renewal-due" as const),
    );
  }),
);

/**
 * The list as "Entfernen" is pressed, for the question (`WaysIn.removalWarning`), so a way in that
 * came or went since the screen read it counts. It gives up after a few seconds, as
 * `KeysState.checkSignOut` does. Nobody reads the rows' names here.
 */
export const check = Atom.family((accountId: string) =>
  runtime(accountId).fn<void>()(() =>
    Effect.gen(function* () {
      const list = yield* Effect.flatMap(WaysInServer.Service, (server) => server.list);
      const names = { here: thisDeviceName(), bySession: () => Option.none() };

      return {
        list,
        rows: WaysIn.rows(list, names, yield* DateTime.now),
        atHand: yield* atHand,
      };
    }).pipe(Effect.timeout("3 seconds"), Effect.provide(waysInServer)),
  ),
);

/** A removal as a screen asks for it: with `renew`, this device renews its key in the same call. */
export interface Removal {
  readonly list: Api.List;
  readonly choice: WaysIn.Chosen;
  readonly dropped: ReadonlySet<string>;
  readonly renew: boolean;
}

/**
 * `WaysIn.remove`. The list reads the server again after it, also after a failure, since the
 * removal may have happened with its answer lost, and the device catches up on its key.
 */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<Removal>()(({ list, choice, dropped, renew }, get) => {
    const removal = {
      sessions: [...choice.sessions],
      passkeys: [...choice.passkeys],
      card: choice.card,
      unconfirmed: choice.unconfirmed,
    };

    return Effect.gen(function* () {
      const server = yield* WaysInServer.Service;

      if (!renew) return yield* server.remove(removal);

      yield* NotebookKeys.removeRenewing(
        list.keys,
        dropped,
        (rotation) => server.removeRenewing(removal, rotation),
        new Set(
          list.passkeys
            .filter(({ id }) => choice.passkeys.has(id))
            .map(({ credentialId }) => credentialId),
        ),
      );

      const kept = list.keys.wrappers
        .map(({ statement }) => statement.id)
        .filter((id) => !dropped.has(id));

      // The removal went through, so a failure from here on leaves the rest to the next review.
      yield* NotebookKeys.renewReviewed(new Set(kept), (rotation) =>
        server.removeRenewing({ sessions: [], passkeys: [], card: false }, rotation),
      ).pipe(
        Effect.andThen(NotebookKeys.relinkAtHand),
        Effect.catchCause((cause) => Effect.logWarning("A step after a review waits", cause)),
      );
    }).pipe(
      Effect.provide(waysInServer),
      Effect.ensuring(
        Effect.sync(() => {
          get.registry.refresh(listed(accountId));
          get.registry.refresh(KeysState.reconciled(accountId));
          get.registry.refresh(KeysState.summary(accountId));
        }),
      ),
    );
  }),
);

/** Whether the device holds the notebook's key, false while that loads. */
const holdsKey = (status: Parameters<typeof NotebookKeys.unlocked>[0]) =>
  Option.getOrElse(NotebookKeys.unlocked(status), () => false);

const isUnreachable = Schema.is(WaysInServer.Unreachable);

/** The server can't be reached: ask again, at most every five minutes. */
const askAgain = Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("5 minutes")]);

/** Whether the account holds a session on this device, by its token, so a new session is a change. */
const token = Atom.family((accountId: string) =>
  Atom.make((get) =>
    AsyncResult.value(get(AccountState.current)).pipe(
      Option.flatten,
      Option.filter((signed) => signed.accountId === accountId),
      Option.flatMap((signed) => signed.token),
    ),
  ).pipe(Atom.withEquality(Equal.equals)),
);

/** This device's session id (`Devices.Device.current`), asked once per session. */
const session = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Option.isNone(get(token(accountId)))
      ? Effect.succeedNone
      : Effect.flatMap(WaysInServer.Service, (server) => server.list).pipe(
          Effect.retry({ schedule: askAgain, while: isUnreachable }),
          Effect.map(({ devices }) =>
            Option.map(
              Option.fromNullishOr(devices.find((device) => device.current)),
              (device) => device.id,
            ),
          ),
          Effect.provide(waysInServer),
        ),
  ),
);

/**
 * Names this device in the notebook under its session (`WaysIn.naming`), at each start and after
 * each new session, once it holds the notebook's key, so a device the student loses later already
 * has its name on the others. A locked device would queue a change it can't send. The tabs mount it.
 */
export const naming = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) => {
    const write = Option.flatMap(AsyncResult.value(get(stored(accountId))), ({ names, notebook }) =>
      holdsKey(get(KeysState.status(accountId)))
        ? WaysIn.naming(
            Option.flatten(AsyncResult.value(get(session(accountId)))),
            names,
            notebook,
            thisDeviceName(),
          )
        : Option.none(),
    );

    return Option.match(write, {
      onNone: () => Effect.void,
      onSome: (args) =>
        Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(DeviceName.set, args)).pipe(
          Effect.catchCause((cause) => Effect.logWarning("This device didn't name itself", cause)),
        ),
    });
  }),
);

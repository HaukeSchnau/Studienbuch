import { Ports } from "@stu/sync/client";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Cover } from "../../infra/device/Cover.ts";
import { ShownSecret } from "../../infra/device/ShownSecret.ts";
import { DeviceOwner } from "../../infra/device-owner/DeviceOwner.ts";
import { layer as deviceOwner } from "../../infra/device-owner/platform.ts";
import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountState } from "../account/AccountState.ts";
import { AppLock } from "./AppLock.ts";

// The app lock as atoms for the root layout, its lock screen and its switch on Profil. Whether it
// is on is a choice of this device, kept in the account's own database, so sign-out deletes it with
// the account and another device of the student decides for itself.

export * as AppLockState from "./AppLockState.ts";

/** What the lock asks of the device. A test puts its own owner and lifecycle in its `layer`. */
export const device = Atom.runtime(Layer.merge(deviceOwner, AppLifecycle.layer));

const account = Atom.family((accountId: string) =>
  Atom.runtime(
    Layer.merge(KeyValueStore.layerSql(), deviceOwner).pipe(
      Layer.provideMerge(AccountEngine.app(accountId)),
    ),
  ),
);

const key = "app-lock";

/** Each time the app comes on screen or leaves it, with the clock's time. */
const moves = device.atom(
  Stream.unwrap(
    Effect.map(Ports.Lifecycle, ({ changes }) =>
      changes.pipe(
        Stream.map((state) => state.foreground),
        Stream.changes,
        Stream.mapEffect((foreground) =>
          Effect.map(Clock.currentTimeMillis, (at) => ({ foreground, at })),
        ),
      ),
    ),
  ),
);

/** `AppLock.Lock` for this run of the app. */
const lock: Atom.Writable<AppLock.Lock, (lock: AppLock.Lock) => AppLock.Lock> = Atom.writable(
  (get) => {
    const current = () => Option.getOrElse(get.self<AppLock.Lock>(), () => AppLock.started);

    get.subscribe(
      moves,
      (result) => {
        if (AsyncResult.isSuccess(result)) {
          get.setSelf(AppLock.moved(current(), result.value.foreground, result.value.at));
        }
      },
      { immediate: true },
    );

    return current();
  },
  (context, change: (lock: AppLock.Lock) => AppLock.Lock) =>
    context.setSelf(change(context.get(lock))),
).pipe(Atom.keepAlive);

/** Whether the app is on screen, also until the platform first says. */
export const foreground = Atom.map(lock, (state) => Option.getOrElse(state.foreground, () => true));

/** How often the app came on screen in this run (`AppLock.Lock`), for `CoverMark`. */
export const returns = Atom.map(lock, (state) => state.returns);

/** How often it locked in this run (`AppLock.Lock`), for a lock screen of its own each time. */
export const lockings = Atom.map(lock, (state) => state.lockings);

/** Whether the notebook opens now (`AppLock.opens`). Writing says that it is out of the way. */
export const opens = Atom.writable<boolean, void>(
  (get) => AppLock.opens(get(lock)),
  (context) => context.set(lock, AppLock.opened),
);

/**
 * How this device checks its owner (`DeviceOwner.Method`), read again each time the app comes on
 * screen, since the owner may have changed the device's lock meanwhile.
 */
export const method = device.atom((get) => {
  get(foreground);

  return Effect.flatMap(DeviceOwner.Service, (owner) => owner.method);
});

const store = Effect.map(KeyValueStore.KeyValueStore, (each) =>
  KeyValueStore.toSchemaStore(each, Schema.Boolean),
);

const stored = Atom.family((accountId: string) =>
  account(accountId).atom(
    Effect.flatMap(store, (each) => each.get(key)).pipe(Effect.map(Option.getOrElse(() => false))),
  ),
);

/**
 * Whether the lock is on for `accountId` on this device. A device that never chose has it off.
 * Writing publishes a value `turn` already stored.
 */
export const on = Atom.family((accountId: string) =>
  Atom.writable(
    (get) => get(stored(accountId)),
    (context, value: boolean) => context.setSelf(AsyncResult.success(value)),
  ),
);

const holder = (current: Atom.Type<typeof AccountState.current>) =>
  current.pipe(
    AsyncResult.value,
    Option.flatten,
    Option.map((signed) => signed.accountId),
  );

/**
 * The account that held the device when the app started, once the device has read its session.
 * Only its lock can be on before the app first shows anything: an account that signs in later
 * starts with an empty database here, so its lock is off until the student turns it on.
 */
const atStart = Atom.make((get): Option.Option<Option.Option<string>> =>
  get.self<Option.Option<Option.Option<string>>>().pipe(
    Option.flatten,
    Option.orElse(() => {
      const current = get(AccountState.current);

      return AsyncResult.isInitial(current) ? Option.none() : current.pipe(holder, Option.some);
    }),
  ),
).pipe(Atom.keepAlive);

/**
 * Whether the lock is on for the account that holds the device, `None` while that is read. Off
 * without an account and in a browser. A setting that can't be read counts as on, so the owner
 * unlocks once rather than the app opening unasked.
 */
const isOn = Atom.make((get): Option.Option<boolean> => {
  if (Option.contains(AsyncResult.value(get(method)), "unsupported")) return Option.some(false);

  const start = get(atStart);

  if (Option.isNone(start)) return Option.none();

  const held = holder(get(AccountState.current));

  if (Option.isNone(held)) return Option.some(false);

  const setting = get(on(held.value));

  if (AsyncResult.isFailure(setting)) return Option.some(true);

  return Option.orElse(AsyncResult.value(setting), () =>
    Option.contains(start.value, held.value) ? Option.none() : Option.some(false),
  );
});

/** Whether the app switcher's picture has to show nothing, `None` while that is unknown. */
export const covered = Atom.make((get) => AppLock.covered(get(isOn), get(ShownSecret.shown)));

/** What the root layout shows (`AppLock.view`). */
export const view = Atom.make((get) => AppLock.view(get(isOn), get(lock)));

/**
 * Keeps the native cover of the app switcher's picture (`Cover.protect`) in step with the lock and with
 * a secret on screen (`AppLock.covered`). The root layout mounts it for the whole run.
 */
export const cover = device.atom((get) =>
  get.stream(covered).pipe(
    Stream.filter(Option.isSome),
    Stream.map((known) => known.value),
    Stream.changes,
    Stream.runForEach(Cover.protect),
  ),
);

const confirmed = (prompt: string) =>
  Effect.flatMap(DeviceOwner.Service, (owner) => owner.confirm(prompt));

/** How many tries failed since it locked. A cancelled one isn't a try. */
const failed = Atom.make(0);

/**
 * The same for the lock's shake. On iOS the answer can come while the system's sheet still hides the
 * app, so what failed there counts once the app is back.
 */
export const failures = Atom.make((get): number => {
  // Read in both cases, or nothing would hold the count while the app is away.
  const count = get(failed);

  return get(foreground) ? count : Option.getOrElse(get.self<number>(), () => 0);
});

/** "Entsperren": asks for the owner, then opens until the app is away longer than the grace. */
export const unlock = device.fn<void>()((_, get) =>
  Effect.gen(function* () {
    yield* confirmed("Studienbuch entsperren").pipe(
      Effect.tapError(({ reason }) =>
        reason === "cancelled" ? Effect.void : Atom.update(failed, (count) => count + 1),
      ),
    );

    const at = yield* Clock.currentTimeMillis;

    get.set(failed, 0);
    get.set(lock, (current) => AppLock.confirmed(current, at, "opening"));
  }),
);

/**
 * Asks once each time it locks, as soon as the app is on screen. Asking again on each return would
 * ask in a loop, since the system's sheet itself takes the app off screen.
 */
export const askOnShow = Atom.make((get) => {
  let asked = 0;

  get.mount(unlock);
  get.subscribe(
    lock,
    (state) => {
      if (state.phase !== "locked" || !Option.contains(state.foreground, true)) return;

      if (asked === state.lockings) return;

      asked = state.lockings;
      get.set(unlock, undefined);
    },
    { immediate: true },
  );
});

/**
 * Turns the lock on or off on this device. Either way the owner confirms first, so nobody turns
 * it off in the minute it stays open, and nobody turns it on who couldn't unlock it again.
 */
export const turn = Atom.family((accountId: string) =>
  account(accountId).fn<boolean>()((value, get) =>
    Effect.gen(function* () {
      yield* confirmed(value ? "App-Sperre einschalten" : "App-Sperre ausschalten");

      yield* Effect.flatMap(store, (each) => each.set(key, value));
      // Armed before the switch shows it on (`cover` follows only afterwards).
      yield* Cover.protect(value);

      const at = yield* Clock.currentTimeMillis;

      get.set(lock, (current) => AppLock.confirmed(current, at, "open"));
      get.set(on(accountId), value);
    }),
  ),
);

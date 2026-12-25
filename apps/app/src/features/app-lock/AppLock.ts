import * as Duration from "effect/Duration";
import * as Option from "effect/Option";

// D61's app lock: when it's on, the app asks for Face ID, a fingerprint or the device's screen lock
// at every start and after it was away longer than `grace`, and shows nothing of the account until
// the owner confirms. It locks this device's screens and is no key: the notebook's encryption stays
// as it is, so the lock adds no way to recover anything and loses nothing.

export * as AppLock from "./AppLock.ts";

/** How long the app may be away before it asks again. */
export const grace = Duration.minutes(1);

export interface Lock {
  /** The owner has to confirm before the app shows the account. Every start begins locked. */
  readonly locked: boolean;
  /** Whether the app is on screen, `None` until the platform first says. */
  readonly foreground: Option.Option<boolean>;
  /** When the app left the screen, while it is away, in epoch milliseconds. */
  readonly awaySince: Option.Option<number>;
  /** How often the app came on screen in this run, so two returns in a row stay apart. */
  readonly returns: number;
}

export const started: Lock = {
  locked: true,
  foreground: Option.none(),
  awaySince: Option.none(),
  returns: 0,
};

/**
 * The app came on screen or left it `at`. Back after `grace` or longer away it locks, and also when
 * the clock went back meanwhile, since then nothing tells how long it was away.
 */
export const moved = (lock: Lock, foreground: boolean, at: number): Lock =>
  foreground
    ? {
        locked:
          lock.locked ||
          Option.exists(
            lock.awaySince,
            (since) => at < since || at - since >= Duration.toMillis(grace),
          ),
        foreground: Option.some(true),
        awaySince: Option.none(),
        returns: lock.returns + 1,
      }
    : {
        ...lock,
        foreground: Option.some(false),
        awaySince: Option.orElse(lock.awaySince, () => Option.some(at)),
      };

/**
 * The owner confirmed `at`. The system's sheet takes the app away while it asks, so time away
 * counts again from here, not from when the sheet opened.
 */
export const unlocked = (lock: Lock, at: number): Lock => ({
  ...lock,
  locked: false,
  awaySince: Option.map(lock.awaySince, () => at),
});

/** What the app shows: `loading` while it doesn't know yet whether the lock is on. */
export type View = "loading" | "open" | "locked";

/** The view for a lock that is on, off, or not read yet (`None`). */
export const view = (on: Option.Option<boolean>, lock: Lock): View =>
  Option.match(on, {
    onNone: () => "loading",
    onSome: (isOn) => (isOn && lock.locked ? "locked" : "open"),
  });

/**
 * Whether the app switcher's picture of the app has to show nothing: while the lock is on, and while a
 * secret stands on the screen, whatever the lock says. `None` as long as the lock's setting is unread and
 * nothing secret shows, so the cover stays as it is.
 */
export const covered = (
  lockIsOn: Option.Option<boolean>,
  secretShown: boolean,
): Option.Option<boolean> => (secretShown ? Option.some(true) : lockIsOn);

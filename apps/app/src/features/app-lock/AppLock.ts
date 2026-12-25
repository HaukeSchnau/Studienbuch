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
  /**
   * `locked` until the owner confirms, then `opening` while the notebook opens over the app, then
   * `open`. Every start begins locked.
   */
  readonly phase: "locked" | "opening" | "open";
  /** How often it locked in this run, so each time asks anew and starts with a closed notebook. */
  readonly lockings: number;
  /** Whether the app is on screen, `None` until the platform first says. */
  readonly foreground: Option.Option<boolean>;
  /** When the app left the screen, while it is away, in epoch milliseconds. */
  readonly awaySince: Option.Option<number>;
  /** How often the app came on screen in this run, so two returns in a row stay apart. */
  readonly returns: number;
}

export const started: Lock = {
  phase: "locked",
  lockings: 1,
  foreground: Option.none(),
  awaySince: Option.none(),
  returns: 0,
};

/**
 * The app came on screen or left it `at`. Back after `grace` or longer away it locks, and also when
 * the clock went back meanwhile, since then nothing tells how long it was away.
 */
export const moved = (lock: Lock, foreground: boolean, at: number): Lock => {
  if (!foreground) {
    return {
      ...lock,
      foreground: Option.some(false),
      awaySince: Option.orElse(lock.awaySince, () => Option.some(at)),
    };
  }

  const locks =
    lock.phase !== "locked" &&
    Option.exists(lock.awaySince, (since) => at < since || at - since >= Duration.toMillis(grace));

  return {
    phase: locks ? "locked" : lock.phase,
    lockings: locks ? lock.lockings + 1 : lock.lockings,
    foreground: Option.some(true),
    awaySince: Option.none(),
    returns: lock.returns + 1,
  };
};

/**
 * The owner confirmed `at`: on the lock screen, whose notebook then opens, or for the switch on Profil,
 * which leaves the app open. The system's sheet takes the app away while it asks, so time away counts
 * again from here, not from when the sheet opened.
 */
export const confirmed = (lock: Lock, at: number, phase: "opening" | "open"): Lock => ({
  ...lock,
  phase,
  awaySince: Option.map(lock.awaySince, () => at),
});

/** The notebook is out of the way. One that locked again meanwhile stays locked. */
export const opened = (lock: Lock): Lock =>
  lock.phase === "opening" ? { ...lock, phase: "open" } : lock;

/** Whether the notebook opens now: not behind the system's sheet, where nobody would see it. */
export const opens = (lock: Lock): boolean =>
  lock.phase === "opening" && !Option.contains(lock.foreground, false);

/** What the app shows: `loading` while it doesn't know yet whether the lock is on. */
export type View = "loading" | Lock["phase"];

/** The view for a lock that is on, off, or not read yet (`None`). */
export const view = (on: Option.Option<boolean>, lock: Lock): View =>
  Option.match(on, {
    onNone: () => "loading",
    onSome: (isOn) => (isOn ? lock.phase : "open"),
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

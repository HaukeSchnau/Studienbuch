import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

// When the screens say that the device is offline, or that the server needs a newer app.

export * as Offline from "./Offline.ts";

/**
 * Whether to show the device as offline, given whether its engine has a connection. The engine
 * passes through "offline" between its attempts to connect, so going offline shows after 2 seconds,
 * and coming back shows at once.
 */
export const shown = (disconnected: Stream.Stream<boolean>): Stream.Stream<boolean> =>
  disconnected.pipe(
    Stream.changes,
    Stream.switchMap((offline) =>
      offline
        ? Duration.seconds(2).pipe(Effect.sleep, Effect.as(true), Stream.fromEffect)
        : Stream.succeed(false),
    ),
    Stream.changes,
  );

/** The engine's connection, as the screens read it. */
export interface Engine {
  /** The engine has had no connection for a while (`shown`). */
  readonly offline: boolean;
  /** Commands the server hasn't settled. */
  readonly waiting: number;
  /** The server needs a newer app, so the engine stopped syncing (`Sync.UpdateRequired`). */
  readonly updateRequired: boolean;
}

/** What the screens show of the engine's connection. */
export interface Shown {
  /** The engine has no connection (`shown`), whether or not the session has ended. */
  readonly disconnected: boolean;
  /**
   * `Some` with the changes that wait for the server while the device has no connection. Not while
   * the session has ended, which the account's notice says, or while the server needs a newer app.
   */
  readonly offline: Option.Option<{ readonly waiting: number }>;
  /**
   * `Some` with the changes that wait while the server needs a newer app. The update banner says so
   * in place of the offline chip, and the changes wait as they do offline.
   */
  readonly updateRequired: Option.Option<{ readonly waiting: number }>;
}

/** What the screens show of `engine`, which is `None` until it reports. */
export const read = (engine: Option.Option<Engine>, ended: boolean): Shown => {
  const disconnected = Option.filter(engine, (now) => now.offline);
  const waits = (now: Engine) => ({ waiting: now.waiting });

  return {
    disconnected: Option.isSome(disconnected),
    offline: Option.map(
      Option.filter(disconnected, (now) => !ended && !now.updateRequired),
      waits,
    ),
    updateRequired: Option.map(
      Option.filter(engine, (now) => now.updateRequired),
      waits,
    ),
  };
};

/** "1 Änderung wartet", or how many wait. */
export const waitingText = (waiting: number) =>
  waiting === 1 ? "1 Änderung wartet" : `${String(waiting)} Änderungen warten`;

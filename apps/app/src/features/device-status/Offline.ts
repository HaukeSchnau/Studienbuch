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

/**
 * Where the changes that wait are: in the device's database, or only in the page's memory, on a
 * public computer or in a private window, where the reload that brings a newer app deletes them.
 */
export type Kept = "device" | "public computer" | "private window";

/** What the update banner says while the server needs a newer app and `waiting` changes wait. */
export const outdated = (waiting: number, kept: Kept) => {
  const stopped = "Diese Version kann nicht mehr abgleichen.";
  const one = waiting === 1;

  if (kept === "device") {
    const waits = waiting === 0 ? "Deine Einträge bleiben" : waitingText(waiting);

    return `${stopped} ${waits} auf diesem Gerät und ${one ? "kommt" : "kommen"} an, sobald du die App aktualisierst.`;
  }

  if (waiting === 0) return `${stopped} Lade die Seite neu.`;

  const lost = one
    ? "1 Änderung steht nur in diesem Fenster und geht beim Neuladen verloren."
    : `${String(waiting)} Änderungen stehen nur in diesem Fenster und gehen beim Neuladen verloren.`;

  // A public computer gets no file (`EntriesRow`).
  const rescue =
    kept === "public computer"
      ? "Schreib sie dir vorher ab."
      : "Sichere sie vorher als PDF oder schreib sie dir ab.";

  return `${stopped} ${lost} ${rescue}`;
};

/** "1 Änderung wartet", or how many wait. */
export const waitingText = (waiting: number) =>
  waiting === 1 ? "1 Änderung wartet" : `${String(waiting)} Änderungen warten`;

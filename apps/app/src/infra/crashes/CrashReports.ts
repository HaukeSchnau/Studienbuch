import type { Crash } from "@stu/api/Crash";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { crashStorage, holdsAtStart } from "./crash-storage.ts";
import { CrashQueue } from "./CrashQueue.ts";
import { CrashReport } from "./CrashReport.ts";

// This device's crash reports (ADR 0052), from the catcher to the send. It works without the
// account, its database and React, any of which may be what crashed, and it is synchronous,
// because React Native ends the app right after a fatal error.

export * as CrashReports from "./CrashReports.ts";

/** `queue` holds the waiting reports. `off` exists once someone turned them off. */
export type Entry = "queue" | "off";

/** Where a device keeps its reports between runs. Neither throws: what fails is lost. */
export interface Storage {
  readonly read: (entry: Entry) => Option.Option<string>;
  readonly write: (entry: Entry, value: Option.Option<string>) => void;
}

/** What Diagnose shows. */
export interface State {
  readonly on: boolean;
  readonly waiting: ReadonlyArray<Crash.Report>;
}

/**
 * Where a device may hold its reports: `kept` in its storage, or in memory while it is `unknown`
 * whose they are, and on a `public` computer.
 */
export type Holding = "kept" | "unknown" | "public";

/**
 * What came of one send. `answered`: the server took the reports or refused them, and would refuse
 * the same ones again. `later`: it may have them, or asked to wait. `unreached`: it never got them.
 */
export type Outcome = "answered" | "later" | "unreached";

const Stored = Schema.fromJsonString(CrashQueue.Queue);
const decode = Schema.decodeOption(Stored);
const encode = Schema.encodeSync(Stored);

export const make = (options: {
  readonly storage: Storage;
  readonly holding: Holding;
  readonly now: () => number;
}) => {
  const { storage, now } = options;
  const listeners = new Set<() => void>();
  let holding = options.holding;
  /** The account whose session a browser holds the reports of. */
  let owner: string | undefined;
  /** Counts the times everything went, so the answer to an earlier send settles nothing after. */
  let generation = 0;
  let memory = CrashQueue.empty;
  /** The switch as this run last heard it, also where the device may not or can't store it. */
  let turned = Option.none<boolean>();
  let segments: ReadonlyArray<string> = [];

  const isOn = () => Option.getOrElse(turned, () => Option.isNone(storage.read("off")));

  const store = (on: boolean) => storage.write("off", on ? Option.none() : Option.some("off"));

  const put = (queue: CrashQueue.Queue) => {
    if (holding === "kept") storage.write("queue", Option.some(encode(queue)));
    else memory = queue;
  };

  const clear = () => {
    memory = CrashQueue.empty;
    storage.write("queue", Option.none());
  };

  /** Forgets everything caught so far, for good. */
  const forget = () => {
    generation += 1;
    clear();
  };

  /** What waits now. A report past its days goes from storage at the first look. */
  const current = () => {
    const held =
      holding === "kept"
        ? storage.read("queue").pipe(
            Option.flatMap(decode),
            Option.getOrElse(() => CrashQueue.empty),
          )
        : memory;

    const queue = CrashQueue.fresh(held, now());

    if (queue !== held) put(queue);

    return queue;
  };

  // The start is that first look, also for an app that never gets a network.
  current();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const set = (queue: CrashQueue.Queue) => {
    put(queue);
    notify();
  };

  /**
   * Queues a report of `thrown`, unless they are off. `places` stand in for its stack where the
   * catcher got no error. Never throws.
   */
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- code can throw any value.
  const caught = (kind: Crash.Kind, thrown: unknown, places?: ReadonlyArray<CrashReport.Place>) => {
    // A getter on `thrown` may throw in turn, and a catcher that throws hides the first error.
    Result.try(() => {
      if (isOn())
        set(CrashQueue.add(current(), CrashReport.of(kind, thrown, segments, now(), places)));
    });
  };

  return {
    caught,
    /** The route the app shows, by the names of its files (`useSegments`), for reports to come. */
    at: (next: ReadonlyArray<string>) => {
      segments = next;
    },
    /**
     * Holds the reports where `next` says from now on, and nowhere else. A session's go with it, so
     * whoever signs in next neither stores nor sees them: `account` tells the sessions apart. So do
     * those caught while "Öffentlicher Computer" was ticked.
     */
    hold: (next: Holding, account?: string) => {
      if (next === "kept" && holding === "kept" && owner === account) return;

      if (
        (owner !== undefined && owner !== account) ||
        (holding === "public" && next !== "public")
      ) {
        forget();
        turned = Option.none();
      }

      owner = account;

      const held = current();

      holding = next;

      if (next === "kept") {
        if (Option.isSome(turned)) store(turned.value);

        memory = CrashQueue.empty;
        set(CrashQueue.merge(current(), held));
      } else {
        clear();
        set(held);
      }
    },
    /** Turns the reports on, or off, which deletes the waiting ones. */
    turn: (next: boolean) => {
      turned = Option.some(next);

      // First, which also makes room for the note in a full storage.
      if (!next) forget();

      if (holding === "kept") store(next);

      notify();
    },
    state: (): State => ({ on: isOn(), waiting: current().reports }),
    /** Calls `listener` after each change of `state`, until the returned function is called. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    /**
     * Sends what waits through `deliver`, at most once an hour. An answer settles the reports it
     * was sent; what happened meanwhile waits for the next send.
     */
    send: Effect.fn("CrashReports.send")(function* <R>(
      deliver: (payload: Crash.Payload) => Effect.Effect<Outcome, never, R>,
    ) {
      const queue = current();
      const startedAt = yield* Clock.currentTimeMillis;
      const payload = isOn() ? CrashQueue.due(queue, startedAt) : undefined;

      if (payload === undefined) return;

      // Before the request, so an app that dies during its sends still makes one an hour.
      set({ ...queue, sentAt: startedAt });

      const sentIn = generation;
      const outcome = yield* deliver(payload);

      if (sentIn !== generation) return;

      if (outcome === "answered") set(CrashQueue.without(current(), payload));

      if (outcome === "unreached") set({ ...current(), sentAt: queue.sentAt });
    }),
  };
};

export type CrashReports = ReturnType<typeof make>;

/** This device's reports. */
export const device = make({
  storage: crashStorage,
  holding: holdsAtStart,
  now: () => Date.now(),
});

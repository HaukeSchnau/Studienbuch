// One tab owns a device's database in the browser (ADR 0014), holding a Web Lock that the browser
// drops with the document, its SQLite worker and their OPFS handles. Other tabs park. "Hier
// verwenden" waits in line for the lock and asks the owner over a BroadcastChannel to reload; an
// owner that holds what only its memory has (`useHold`) refuses with its reason.

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { use, useEffect, useState } from "react";

export * as TabOwner from "./TabOwner.ts";

/** Another tab owns the device, so this one may not open its storage. */
export class InUse extends Schema.TaggedError<InUse, { readonly brand: unique symbol }>()(
  "TabOwner.InUse",
  { device: Schema.String },
) {}

/**
 * "blocked": the browser refuses the device's lock, as one that blocks the site's storage does.
 * Without the lock no tab may open the device's database.
 */
export type Ownership = "owner" | "parked" | "blocked";

const lockName = (device: string) => `studienbuch:${device}`;
const release = "release";

/** How long a page waits for the lock before another tab counts as the owner, in milliseconds. */
const patience = 1000;

/** The owner's answer to `release` while it holds something (`useHold`). */
const Refused = Schema.Struct({ refused: Schema.String });

const refusal = Schema.decodeUnknownOption(Refused);

const holds = new Map<string, string>();

const holdUntilTheDocumentDies = () => new Promise<void>(() => {});

const releaseWhenAsked = (device: string) => {
  const channel = new BroadcastChannel(lockName(device));

  channel.addEventListener("message", (event) => {
    if (event.data !== release) return;

    const held = holds.get(device);

    if (held !== undefined) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
      channel.postMessage(Refused.make({ refused: held }));

      return;
    }

    // The asking tab already waits for the lock, so it comes before this one's next page.
    window.location.reload();
  });
};

const claims = new Map<string, Promise<Ownership>>();

/** Whether this tab may open the device's database. Asks once per document. */
export const claim = (device: string) => {
  const existing = claims.get(device);

  if (existing !== undefined) return existing;

  const claimed = new Promise<Ownership>((resolve) => {
    const waiting = new AbortController();
    let answer: Ownership | undefined;

    const say = (ownership: Ownership) => {
      answer ??= ownership;
      resolve(answer);
    };

    navigator.locks
      .request(lockName(device), { signal: waiting.signal }, () => {
        if (waiting.signal.aborted) return undefined;

        releaseWhenAsked(device);
        say("owner");

        return holdUntilTheDocumentDies();
      })
      .catch(() => say("blocked"));

    /** Unless it was granted meanwhile. A grant that comes later lets go at once. */
    const giveUp = (ownership: Ownership) => {
      if (answer !== undefined) return;

      waiting.abort();
      say(ownership);
    };

    // A page that was busy since it asked may own the lock without knowing. The browser brings that
    // grant before it says who holds the lock, so a holder it names then is another tab.
    const look = async () => {
      if (answer !== undefined) return;

      const { held = [] } = await navigator.locks.query();

      if (held.some(({ name }) => name === lockName(device))) giveUp("parked");
      else lookLater();
    };

    // After a reload the page before may still hold the lock for a moment.
    const lookLater = () =>
      setTimeout(() => {
        look().catch(() => giveUp("blocked"));
      }, patience);

    lookLater();
  }).catch((): Ownership => "blocked");

  claims.set(device, claimed);

  return claimed;
};

/**
 * Succeeds once this tab owns the device, for the code that opens its storage: a second worker on
 * the same OPFS directory waits forever instead of failing (ADR 0014).
 */
export const own = (device: string) =>
  Effect.flatMap(
    Effect.promise(() => claim(device)),
    (ownership) => (ownership === "owner" ? Effect.void : Effect.fail(InUse.make({ device }))),
  );

/**
 * "Hier verwenden": the owner reloads, and this tab, first in line for the lock, owns the device. An
 * owner that holds something stays and names it, and this tab stays parked.
 */
export const takeOver = (device: string) => {
  const channel = new BroadcastChannel(lockName(device));
  const asking = new AbortController();

  return new Promise<Option.Option<string>>((resolve) => {
    channel.addEventListener("message", (event) => {
      const refused = refusal(event.data);

      if (Option.isNone(refused)) return;

      asking.abort();
      channel.close();
      resolve(Option.some(refused.value.refused));
    });

    navigator.locks
      .request(lockName(device), { signal: asking.signal }, () => {
        // The owner refused and let go before the abort reached the queue.
        if (asking.signal.aborted) return undefined;

        channel.close();
        releaseWhenAsked(device);
        claims.set(device, Promise.resolve("owner"));
        resolve(Option.none());

        return holdUntilTheDocumentDies();
      })
      .catch(() => {
        // Aborted after a refusal, which resolved already.
      });

    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no target origin
    channel.postMessage(release);
  });
};

/**
 * Keeps this tab the owner of `device` while mounted, for what only this tab's memory holds:
 * another tab's "Hier verwenden" shows `reason` instead of taking over.
 */
export function useHold(device: string, reason: string) {
  useEffect(() => {
    holds.set(device, reason);

    return () => {
      holds.delete(device);
    };
  }, [device, reason]);
}

/**
 * This tab's ownership of `device`, for the gate that renders the app only in the owner. Suspends
 * until the browser answers the first claim. `takeOver` is "Hier verwenden": the state reads
 * "taking over" until the other tab let go, then "owner", or "parked" again with the owner's reason
 * in `refused`.
 */
export function useOwnership(device: string) {
  const [state, setState] = useState<Ownership | "taking over">(use(claim(device)));
  const [refused, setRefused] = useState(Option.none<string>());

  return {
    state,
    refused,
    takeOver: () => {
      setState("taking over");
      void takeOver(device).then((answer) => {
        setRefused(answer);
        setState(Option.isNone(answer) ? "owner" : "parked");
      });
    },
  };
}

import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { AccountState } from "./AccountState.ts";
import { Address } from "./Address.ts";

// The account's email address as atoms for Profil's row and its screen (`Address`).

export * as AddressState from "./AddressState.ts";

const { runtime } = AccountState;

const standing = runtime
  .atom(
    Stream.unwrap(Effect.map(Address.Service, ({ standing }) => SubscriptionRef.changes(standing))),
  )
  .pipe(Atom.keepAlive);

/** The way in that stays after a removal, as the screen says it. */
export type StaysBy = "mit deiner Notfallkarte" | "mit deinem Passkey";

export interface Typed {
  /** For the next code. */
  readonly email: string;
  /** Whether it replaces the address the account has. */
  readonly replacing: boolean;
  /** What stays after a removal here. */
  readonly removed: Option.Option<StaysBy>;
}

export const untyped: Typed = { email: "", replacing: false, removed: Option.none() };

/** What the student typed on the address's page, in memory, until the next page has it as a device folds. */
export const typed = Atom.family((_accountId: string) =>
  Atom.make(untyped).pipe(Atom.setIdleTTL("5 seconds")),
);

/** The account `standing` is about, which follows the one the device holds a moment later. */
const about = Atom.make((get) =>
  Option.flatMap(AsyncResult.value(get(standing)), ({ account }) => account),
).pipe(
  Atom.withEquality(Equal.equals),
  // While `reading` first builds, nothing observes this yet, and a lazy atom passes a change on
  // without comparing it: a read that ends in the same tick then starts itself over.
  Atom.setLazy(false),
);

/** Whether the device can reach the server, as a value that changes only when that does. */
const online = Atom.make((get) =>
  Option.exists(AsyncResult.value(get(AppLifecycle.state)), (state) => state.online),
);

/**
 * Asks the server for the address (`Address.read`), again once the device is back online, with each
 * new session and for each account.
 */
export const reading = runtime.atom((get) => {
  get(about);
  get(online);
  get(AccountState.current);

  return Address.read;
});

/** What the device knows of `accountId`'s address, or nothing yet. */
export const useStanding = (accountId: string): Address.Standing => {
  const now = AsyncResult.value(useAtomValue(standing));

  return Option.getOrElse(
    Option.filter(now, ({ account }) => Option.contains(account, accountId)),
    () => Address.nothingOf(Option.some(accountId)),
  );
};

/** "Code schicken" (`Address.request`). */
export const request = runtime.fn<string>()((email) => Address.request(email));

/**
 * The steps of one wait for a code: "Bestätigen", with `password` where the account has none
 * (`Address.asksPassword`), and "Neuen Code schicken". Each wait makes its own, so its answers
 * never show in the wait for another address.
 */
export const waitSteps = () => ({
  confirm: runtime.fn<{
    readonly code: string;
    readonly password: Option.Option<string>;
  }>()(({ code, password }) => Address.confirm(code, password)),
  resend: runtime.fn<string>()((email) => Address.request(email)),
});

/** "Entfernen", for the address its question named. */
export const remove = runtime.fn<string>()((email) => Address.remove(email));

export const cancel = runtime.fn<void>()(() => Address.cancel);

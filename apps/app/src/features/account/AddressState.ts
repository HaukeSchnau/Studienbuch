import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { KeysState } from "../keys/KeysState.ts";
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

/** The account `standing` is about, which follows the one the device holds a moment later. */
const about = Atom.make((get) =>
  Option.flatMap(AsyncResult.value(get(standing)), ({ account }) => account),
).pipe(Atom.withEquality(Equal.equals));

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

/** "Neuen Code schicken": `request` again, apart from it so its own answer shows under the code. */
export const resend = runtime.fn<string>()((email) => Address.request(email));

/** `password` where the account has none (`Address.asksPassword`). */
export const confirm = runtime.fn<{
  readonly code: string;
  readonly password: Option.Option<string>;
}>()(({ code, password }, get) =>
  Effect.tap(Address.confirm(code, password), () => waysChanged(get)),
);

/** "Entfernen", for the address its question named. */
export const remove = runtime.fn<string>()((email, get) =>
  Effect.tap(Address.remove(email), () => waysChanged(get)),
);

export const cancel = runtime.fn<void>()(() => Address.cancel);

// "Kurz bestätigen" on a screen below this one still holds the ways in from before.
const waysChanged = (get: Atom.FnContext) =>
  Effect.sync(() => {
    const held = Option.flatten(AsyncResult.value(get.registry.get(AccountState.current)));

    if (Option.isSome(held)) get.registry.refresh(KeysState.waysIn(held.value.accountId));
  });

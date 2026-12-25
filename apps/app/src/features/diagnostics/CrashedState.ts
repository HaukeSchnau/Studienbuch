import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";

import { Keychain } from "../../infra/keychain/Keychain.ts";
import { Account } from "../account/Account.ts";
import { AccountState } from "../account/AccountState.ts";

export * as CrashedState from "./CrashedState.ts";

const isKeychainFailure = Schema.is(Keychain.Unavailable);

/** The part of the device's storage that failed. */
type Failed = "keychain" | "database";

/** What of the storage failed when `error` or its cause is that, thrown by a screen that read it. */
export const failedBy = (error: Error): Failed | undefined =>
  // A getter on the error can throw, and the crash screen has nobody to catch it.
  Result.try((): Failed | undefined => {
    const both = [error, error.cause];

    if (both.some(isKeychainFailure)) return "keychain";

    return both.some(SqlError.isSqlError) ? "database" : undefined;
  }).pipe(Result.getOrElse(() => undefined));

/**
 * Whether the account's entries can be read, as its outbox was, or what failed. `unknown` while the
 * database answers, and without an account.
 */
export const entries = Atom.make((get): "readable" | "unknown" | Failed => {
  const current = get(AccountState.current);

  if (Account.access(current) === "keychain-failed") return "keychain";

  return current.pipe(
    AsyncResult.value,
    Option.flatten,
    Option.match({
      onNone: () => "unknown",
      onSome: ({ accountId }) =>
        AsyncResult.match(get(AccountState.unsent(accountId)), {
          onInitial: () => "unknown",
          onFailure: ({ cause }) =>
            Option.exists(Cause.findErrorOption(cause), isKeychainFailure)
              ? "keychain"
              : "database",
          onSuccess: () => "readable",
        }),
    }),
  );
});

/**
 * Whether the student left a crash for the Übersicht in the last minute. Nobody reads it in
 * between, so it starts over after that.
 */
export const left = Atom.make(false).pipe(Atom.setIdleTTL("1 minute"));

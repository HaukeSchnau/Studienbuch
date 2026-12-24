/**
 * How a console command finds the account it names: by `--account <id>`, or for `access admit` and
 * `accounts show` by `--email -` with the address on standard input. sudo and systemd-run log the
 * command line to the journal, so an address never goes on it. Nothing here prints, logs or fails
 * with the address either, since the journal keeps what the console prints.
 */
import { Accounts } from "@stu/api/Accounts";
import * as CliError from "effect/cli/CliError";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

export * as AccountLookup from "./AccountLookup.ts";

/** What a command names an account by. */
export type Named = Data.TaggedEnum<{
  Id: { readonly account: string };
  Email: { readonly address: string };
}>;

export const Named = Data.taggedEnum<Named>();

/** The command names the account by both `--email` and `--account`, or by neither. */
export class AccountRequired extends Schema.TaggedError<
  AccountRequired,
  { readonly brand: unique symbol }
>()("AccountLookup.AccountRequired", {}) {
  override get [CliError.userMessage]() {
    return "Name the account by --account <id>, or by --email - with its address on standard input, one of them";
  }
}

/** `--email` came with an address, which the journal already holds with the command line. */
export class AddressInArguments extends Schema.TaggedError<
  AddressInArguments,
  { readonly brand: unique symbol }
>()("AccountLookup.AddressInArguments", {}) {
  override get [CliError.userMessage]() {
    return "The command line lands in the journal, so pass the address on standard input instead: `echo <address> | ssh srv-2 sudo -n fleet console <service> … --email -`, or name the account by --account <id>";
  }
}

/** `--email -` found no line on standard input. */
export class NoAddress extends Schema.TaggedError<NoAddress, { readonly brand: unique symbol }>()(
  "AccountLookup.NoAddress",
  {},
) {
  override get [CliError.userMessage]() {
    return "--email - reads the address from standard input, which held none";
  }
}

/**
 * No account has the id or the address. Every address without an account answers the same, and
 * the answer never repeats it.
 */
export class UnknownAccount extends Schema.TaggedError<
  UnknownAccount,
  { readonly brand: unique symbol }
>()("AccountLookup.UnknownAccount", { account: Schema.OptionFromNullOr(Schema.String) }) {
  override get [CliError.userMessage]() {
    return Option.match(this.account, {
      onNone: () => "No account has this address",
      onSome: (account) => `No account has the id ${account}`,
    });
  }
}

/**
 * The account's address isn't confirmed, so it may be a stranger's, which `Expiry` deletes within
 * hours unless the account holds a school by then.
 */
export class Unconfirmed extends Schema.TaggedError<
  Unconfirmed,
  { readonly brand: unique symbol }
>()("AccountLookup.Unconfirmed", { account: Schema.String }) {
  override get [CliError.userMessage]() {
    return `${this.account} hasn't confirmed its address, so it can't be admitted yet. The student confirms it with the code from the sign-up mail, or signs up again for a new mail, which admits it to the access code's school. For anything else, run admit again once it is confirmed.`;
  }
}

/** The flags a command names an account by, one of them. */
export const flags = {
  account: Flag.String("account").pipe(Flag.withDescription("The account's id"), Flag.optional),
  email: Flag.String("email").pipe(
    Flag.withDescription(
      "`-`, to read the account's address from standard input, which keeps it off the command line the journal holds. The output never repeats it",
    ),
    Flag.optional,
  ),
};

/**
 * Standard input to its end, after a prompt when a person types it. Reading only a first line would
 * leave stdin open, and Node with it after the answer.
 */
const addressFromStdin = Effect.fn("AccountLookup.addressFromStdin")(function* () {
  const stdio = yield* Stdio.Stdio;

  if (yield* stdio.stdinIsTerminal) {
    yield* Console.error("The account's address, then Enter and Ctrl-D:");
  }

  const address = (yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)).trim();

  return address === "" ? yield* NoAddress.make() : address;
});

/** The one of `--email` and `--account` the command was given. */
export const named = Effect.fn("AccountLookup.named")(function* (given: {
  readonly email: Option.Option<string>;
  readonly account: Option.Option<string>;
}) {
  if (Option.isSome(given.email) === Option.isSome(given.account)) {
    return yield* AccountRequired.make();
  }

  if (Option.isNone(given.email)) {
    return Named.Id({ account: Option.getOrElse(given.account, () => "") });
  }

  if (given.email.value !== "-") return yield* AddressInArguments.make();

  return Named.Email({ address: yield* addressFromStdin() });
});

/** An account as the console names it: `none` for one without an address. */
export interface Account {
  readonly id: string;
  readonly address: "confirmed" | "unconfirmed" | "none";
  readonly createdAt: DateTime.Utc;
}

/** The account `named` names, or `UnknownAccount`. An address matches in any case. */
export const find = Effect.fn("AccountLookup.find")(function* (named: Named) {
  const sql = yield* SqlClient.SqlClient;

  const [found] = yield* sql<{
    readonly id: string;
    readonly email: string;
    readonly confirmed: boolean;
    readonly createdAt: Date;
  }>`
    select id, email, "emailVerified" as confirmed, "createdAt" from auth_user
    where ${Named.$match(named, {
      Id: ({ account }) => sql`id = ${account}`,
      Email: ({ address }) => sql`lower(email) = lower(${address})`,
    })}
  `;

  if (found === undefined) {
    return yield* UnknownAccount.make({
      account: Named.$match(named, {
        Id: ({ account }) => Option.some(account),
        Email: () => Option.none(),
      }),
    });
  }

  return {
    id: found.id,
    // A placeholder address has nothing to confirm. A confirmed one only ever gives way to
    // another confirmed one or to a placeholder (`AccountAddress`).
    address: Accounts.isPlaceholder(found.email)
      ? "none"
      : found.confirmed
        ? "confirmed"
        : "unconfirmed",
    createdAt: DateTime.fromDateUnsafe(found.createdAt),
  } satisfies Account;
});

/** The account with the id, or `UnknownAccount`, which a typo would otherwise answer with "0". */
export const byId = (account: string) => find(Named.Id({ account }));

/** Fails with `Unconfirmed` while the account's address waits for its code. */
export const confirmed = (account: Account) =>
  account.address === "unconfirmed"
    ? Effect.fail(Unconfirmed.make({ account: account.id }))
    : Effect.void;

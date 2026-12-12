/**
 * `console accounts`: one account's state (`show`), its lock (`lock`, `unlock`, `locked`) and the
 * 13-month sweep (`inactive`). Everything here prints ids, kinds, times and counts.
 */
import { CryptoSuite } from "@stu/e2ee";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { LockoutsCommand } from "../auth/LockoutsCommand.ts";
import { AccountLookup } from "./AccountLookup.ts";
import { AccountReport } from "./AccountReport.ts";
import { InactiveAccounts } from "./InactiveAccounts.ts";

export * as AccountsCommand from "./AccountsCommand.ts";

const show = Effect.fn("AccountsCommand.show")(
  function* (flags: Parameters<typeof AccountLookup.named>[0]) {
    const account = yield* AccountLookup.find(yield* AccountLookup.named(flags));

    yield* Console.log(AccountReport.lines(yield* AccountReport.of(account)).join("\n"));
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

export const command = Command.make("accounts").pipe(
  Command.withDescription(
    "Accounts: their state, their locks, and their deletion after 13 months away",
  ),
  Command.withSubcommands([
    Command.make(
      "show",
      {
        account: Flag.String("account").pipe(
          Flag.withDescription("The account's id"),
          Flag.optional,
        ),
        email: Flag.String("email").pipe(
          Flag.withDescription("The account's address, which the output never repeats"),
          Flag.optional,
        ),
      },
      show,
    ).pipe(
      Command.withDescription(
        "Prints an account's lock, deletion day, schools, sessions, passkeys, Notfallkarte and key state, as ids, times and counts",
      ),
    ),
    ...LockoutsCommand.commands,
    InactiveAccounts.command,
  ]),
);

/**
 * `console keys`: operator reads of accounts' keys. They print counts and account ids, never key
 * material.
 */
import { CryptoSuite } from "@stu/e2ee";
import * as Command from "effect/cli/Command";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { KeyStore } from "./KeyStore.ts";

export * as KeysCommand from "./KeysCommand.ts";

const scanEmptyPrf = Effect.gen(function* () {
  const found = yield* KeyStore.scanEmptyPrf();

  yield* Console.log(
    [
      `Checked ${found.wrappers} passkey wrappers of ${found.accounts} accounts.`,
      `${found.matchingWrappers} of them were made from an empty PRF output, in ${found.matchingAccounts.length} accounts${found.matchingWrappers === 0 ? "." : ":"}`,
      ...found.matchingAccounts,
    ].join("\n"),
  );
}).pipe(Effect.provide(CryptoSuite.layer));

export const command = Command.make("keys").pipe(
  Command.withDescription("Accounts' keys"),
  Command.withSubcommands([
    Command.make("scan-empty-prf", {}, () => scanEmptyPrf).pipe(
      Command.withDescription(
        "Lists the accounts with a passkey wrapper made from an empty PRF output, whose seals the server can open. It only reads",
      ),
    ),
  ]),
);

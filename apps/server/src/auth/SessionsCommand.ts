/**
 * `console sessions end`: an operator's lever in an incident (AVV § 7(2), GDPR Art. 32). It ends
 * the sessions of one account, of every account at one school, or of all accounts. Without
 * `--confirm` it only counts them. It prints counts and the ids the operator named, nothing else.
 */
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Schools } from "../school/Schools.ts";
import { Sessions } from "./Sessions.ts";

export * as SessionsCommand from "./SessionsCommand.ts";

/** The command names no scope, or more than one. */
export class ScopeRequired extends Schema.TaggedError<
  ScopeRequired,
  { readonly brand: unique symbol }
>()("SessionsCommand.ScopeRequired", {}) {
  override get [CliError.userMessage]() {
    return "Name whose sessions end: --account <id>, --school <id> or --all, one of them";
  }
}

/** No account has the id, which a typo would otherwise answer with "0 sessions". */
export class UnknownAccount extends Schema.TaggedError<
  UnknownAccount,
  { readonly brand: unique symbol }
>()("SessionsCommand.UnknownAccount", { account: Schema.String }) {
  override get [CliError.userMessage]() {
    return `No account has the id ${this.account}`;
  }
}

/** A count without `--confirm`, which ended nothing. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("SessionsCommand.NotConfirmed", {}) {
  override get [CliError.userMessage]() {
    return "Nothing was ended. To end these sessions, run the command again with --confirm.";
  }
}

/** Fails with `UnknownAccount` unless an account has the id. */
export const known = Effect.fn("SessionsCommand.known")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`select 1 from auth_user where id = ${account}`;

  if (found.length === 0) return yield* UnknownAccount.make({ account });
});

const scopeOf = Effect.fn("SessionsCommand.scopeOf")(function* (options: {
  readonly account: Option.Option<string>;
  readonly school: Option.Option<string>;
  readonly all: boolean;
}) {
  const named = [Option.isSome(options.account), Option.isSome(options.school), options.all];

  if (named.filter(Boolean).length !== 1) return yield* ScopeRequired.make();

  if (Option.isSome(options.account)) {
    const account = options.account.value;
    yield* known(account);

    return Sessions.Scope.Account({ account });
  }

  if (Option.isSome(options.school)) {
    return Sessions.Scope.School({ school: yield* Schools.idOf(options.school.value) });
  }

  return Sessions.Scope.All();
});

const counting = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** What `Sessions.count` or `Sessions.end` counted in `scope`, in ids and counts only. */
export const described = (
  scope: Sessions.Scope,
  { sessions, accounts, cardOnly }: Sessions.Counted,
) =>
  [
    `${counting(sessions, "session", "sessions")} of ${counting(accounts, "account", "accounts")}`,
    Sessions.Scope.$match(scope, {
      Account: ({ account }) => ` (account ${account})`,
      School: ({ school }) => ` at ${school}`,
      All: () => ", every account's",
    }),
    cardOnly === 0
      ? ""
      : `. ${counting(cardOnly, "account signs in again only with its", "accounts sign in again only with their")} Notfallkarte, having no address and no passkey`,
  ].join("");

const end = Effect.fn("SessionsCommand.end")(function* (options: {
  readonly account: Option.Option<string>;
  readonly school: Option.Option<string>;
  readonly all: boolean;
  readonly confirm: boolean;
}) {
  const scope = yield* scopeOf(options);

  if (!options.confirm) {
    yield* Console.log(`Ending them ends ${described(scope, yield* Sessions.count(scope))}.`);

    return yield* NotConfirmed.make();
  }

  yield* Console.log(
    [
      `Ended ${described(scope, yield* Sessions.end(scope))}.`,
      "Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each device keeps its entries and unsent changes, stops syncing and asks to sign in again, then sends what waited.",
    ].join("\n"),
  );
});

export const command = Command.make("sessions").pipe(
  Command.withDescription("Accounts' sessions, one per signed-in device"),
  Command.withSubcommands([
    Command.make(
      "end",
      {
        account: Flag.String("account").pipe(
          Flag.withDescription("Ends this account's sessions, by its id"),
          Flag.optional,
        ),
        school: Flag.String("school").pipe(
          Flag.withDescription(
            "Ends the sessions of every account with access to this school, such as igs-lilienthal",
          ),
          Flag.optional,
        ),
        all: Flag.Boolean("all").pipe(
          Flag.withDescription("Ends every account's sessions"),
          Flag.withDefault(false),
        ),
        confirm: Flag.Boolean("confirm").pipe(
          Flag.withDescription("Ends the sessions. Without it, the command only counts them"),
          Flag.withDefault(false),
        ),
      },
      end,
    ).pipe(
      Command.withDescription(
        "Signs devices out in an incident: their connections close at once, and each device keeps its entries and unsent changes and asks to sign in again. Ends nothing else: accounts, keys, passkeys and passwords stay",
      ),
    ),
  ]),
);

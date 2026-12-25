/**
 * `console sessions end`: an operator's lever in an incident (AVV Anlage 1 Nr. 11, GDPR Art. 32).
 * It ends the sessions of one account, of every account at one school, or of all accounts. Without
 * `--confirm` it only counts them. It prints counts and the ids the operator named, nothing else.
 */
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountLookup } from "../account/AccountLookup.ts";
import { Containment } from "../account/Containment.ts";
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

/** A count without `--confirm`, which ended nothing. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("SessionsCommand.NotConfirmed", {}) {
  override get [CliError.userMessage]() {
    return "Nothing was ended. To end these sessions, run the command again with --confirm.";
  }
}

const scopeOf = Effect.fn("SessionsCommand.scopeOf")(function* (options: {
  readonly account: Option.Option<string>;
  readonly school: Option.Option<string>;
  readonly all: boolean;
}) {
  const named = [Option.isSome(options.account), Option.isSome(options.school), options.all];

  if (named.filter(Boolean).length !== 1) return yield* ScopeRequired.make();

  if (Option.isSome(options.account)) {
    const { id } = yield* AccountLookup.byId(options.account.value);

    return Sessions.Scope.Account({ account: id });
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

/** What ending an account's sessions from the console does to its key (`Containment`). */
export const renewalNotice =
  "Its key renewal is due. The first of its devices that signs in again and holds the key renews it, leaving out the ended devices and every passkey link; each passkey links itself again at its next use on a device with the key. Until then its encrypted changes wait. A device whose key another device renewed first needs the Notfallkarte, or a passkey used since on a device with the key, before it sends.";

const end = Effect.fn("SessionsCommand.end")(function* (options: {
  readonly account: Option.Option<string>;
  readonly school: Option.Option<string>;
  readonly all: boolean;
  readonly confirm: boolean;
}) {
  const scope = yield* scopeOf(options);

  // A leaked token carries no key, and a renewal for each account would have every other device
  // unlock again, so only one account's end makes a renewal due (ADR 0047).
  const account = scope._tag === "Account" ? Option.some(scope.account) : Option.none<string>();

  if (!options.confirm) {
    const counted = described(scope, yield* Sessions.count(scope));

    yield* Console.log(
      Option.isSome(account)
        ? `Ending them ends ${counted}, and makes its key renewal due.`
        : `Ending them ends ${counted}. Keys stay; to renew an account's key, end its sessions with --account.`,
    );

    return yield* NotConfirmed.make();
  }

  const ended = Option.isSome(account)
    ? yield* Containment.endSessions(account.value)
    : { ...(yield* Sessions.end(scope)), due: false };

  yield* Console.log(
    [
      `Ended ${described(scope, ended)}.`,
      "Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each device keeps its entries and unsent changes, stops syncing and asks to sign in again, then sends what waited.",
      ...(ended.due ? [renewalNotice] : []),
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
        "Signs devices out in an incident: their connections close at once, and each device keeps its entries and unsent changes and asks to sign in again. With --account, the account's key renewal becomes due. Ends nothing else: accounts, passkeys and passwords stay",
      ),
    ),
  ]),
);

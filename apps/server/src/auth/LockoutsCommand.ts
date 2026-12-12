/**
 * `console accounts lock`, `unlock` and `locked`: an operator's lever when someone else can sign
 * in to an account, with its password or a copy of its Notfallkarte (AVV § 7(2), GDPR Art. 32).
 * Without `--confirm`, lock and unlock only say what they would do. They print ids, the operator's
 * tag and counts, nothing else.
 */
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountLookup } from "../account/AccountLookup.ts";
import { AccountReport } from "../account/AccountReport.ts";
import { Containment } from "../account/Containment.ts";
import { Lockouts } from "./Lockouts.ts";
import { Sessions } from "./Sessions.ts";
import { SessionsCommand } from "./SessionsCommand.ts";

export * as LockoutsCommand from "./LockoutsCommand.ts";

/** A lock or an unlock without `--confirm`, which changed nothing. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("LockoutsCommand.NotConfirmed", {}) {
  override get [CliError.userMessage]() {
    return "Nothing changed. To go ahead, run the command again with --confirm.";
  }
}

const since = (lockout: Lockouts.Lockout) =>
  `since ${DateTime.formatIso(lockout.lockedAt)}, reason ${lockout.reason}`;

const lock = Effect.fn("LockoutsCommand.lock")(function* (options: {
  readonly account: string;
  readonly reason: typeof Lockouts.Reason.Type;
  readonly confirm: boolean;
}) {
  const { account, reason } = options;
  yield* AccountLookup.byId(account);

  const scope = Sessions.Scope.Account({ account });
  const earlier = yield* Lockouts.find(account);

  const already = Option.match(earlier, {
    onNone: () => [],
    onSome: (lockout) => [`${account} is locked already, ${since(lockout)}.`],
  });

  if (!options.confirm) {
    yield* Console.log(
      [
        ...already,
        `Locking ${account} refuses every way in until \`accounts unlock\`, ends ${SessionsCommand.described(scope, yield* Sessions.count(scope))}, and makes its key renewal due.`,
      ].join("\n"),
    );

    return yield* NotConfirmed.make();
  }

  const ended = yield* Containment.lock(account, reason);

  yield* Console.log(
    [
      ...(Option.isSome(earlier) ? already : [`Locked ${account}, reason ${reason}.`]),
      `Ended ${SessionsCommand.described(scope, ended)}.`,
      "Its open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each device keeps its entries and unsent changes, and says the account is locked when it tries to sign in. Every way in refuses until `accounts unlock`.",
      ...(ended.due ? [SessionsCommand.renewalNotice] : []),
    ].join("\n"),
  );
});

const unlock = Effect.fn("LockoutsCommand.unlock")(function* (options: {
  readonly account: string;
  readonly confirm: boolean;
}) {
  const { account } = options;
  yield* AccountLookup.byId(account);

  const lockout = yield* Lockouts.find(account);

  if (Option.isNone(lockout)) return yield* Console.log(`${account} isn't locked.`);

  if (!options.confirm) {
    yield* Console.log(
      `Unlocking ${account}, locked ${since(lockout.value)}, lets every way in sign in again.`,
    );

    return yield* NotConfirmed.make();
  }

  yield* Lockouts.unlock(account);

  yield* Console.log(`Unlocked ${account}. Its devices sign in as before, then send what waited.`);
});

const locked = Effect.fn("LockoutsCommand.locked")(function* () {
  const lockouts = yield* Lockouts.list();

  // The 13-month sweep deletes a locked account too, so a forgotten lock shows its day here.
  const lines = yield* Effect.forEach(
    lockouts,
    (lockout) =>
      Effect.map(AccountReport.deletionOf(lockout.account), (deletion) =>
        [
          `${lockout.account}  ${since(lockout)}`,
          ...Option.toArray(Option.map(deletion, AccountReport.deletionText)),
        ].join(", "),
      ),
    { concurrency: 1 },
  );

  yield* Console.log(lines.length === 0 ? "No account is locked." : lines.join("\n"));
});

const account = Flag.String("account").pipe(Flag.withDescription("The account's id"));

const confirm = Flag.Boolean("confirm").pipe(
  Flag.withDescription("Goes ahead. Without it, the command only says what it would do"),
  Flag.withDefault(false),
);

/** The subcommands of `console accounts`. */
export const commands = [
  Command.make(
    "lock",
    {
      account,
      reason: Flag.String("reason").pipe(
        Flag.withSchema(Lockouts.Reason),
        Flag.withDescription(
          "A tag the lock keeps, such as the incident's id: lowercase letters, digits, '.', '_' and '-'",
        ),
      ),
      confirm,
    },
    lock,
  ).pipe(
    Command.withDescription(
      "Locks an account whose password or Notfallkarte someone else may hold: ends its sessions and makes its key renewal due, and every way in refuses until `accounts unlock`. Each device keeps its entries and unsent changes",
    ),
  ),
  Command.make("unlock", { account, confirm }, unlock).pipe(
    Command.withDescription("Ends an account's lock, so it signs in again"),
  ),
  Command.make("locked", {}, locked).pipe(
    Command.withDescription("Lists the locked accounts, with when and why each was locked"),
  ),
];

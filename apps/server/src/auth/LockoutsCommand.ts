/**
 * `console accounts remove`, `lock`, `unlock` and `locked`: an operator's levers when someone else
 * holds a student's phone, password, passkey or Notfallkarte (AVV § 7(2), GDPR Art. 32). Without
 * `--confirm`, remove, lock and unlock only say what they would do. They print ids, the operator's
 * tag and counts, nothing else.
 */
import { CryptoSuite } from "@stu/e2ee";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountLookup } from "../account/AccountLookup.ts";
import { AccountReport } from "../account/AccountReport.ts";
import { Containment } from "../account/Containment.ts";
import { WaysIn } from "../account/WaysIn.ts";
import { Lockouts } from "./Lockouts.ts";
import { Sessions } from "./Sessions.ts";
import { SessionsCommand } from "./SessionsCommand.ts";

export * as LockoutsCommand from "./LockoutsCommand.ts";

/** A removal, lock, unlock or deletion without `--confirm`, which changed nothing. */
export class NotConfirmed extends Schema.TaggedError<
  NotConfirmed,
  { readonly brand: unique symbol }
>()("LockoutsCommand.NotConfirmed", {}) {
  override get [CliError.userMessage]() {
    return "Nothing changed. To go ahead, run the command again with --confirm.";
  }
}

/** A session `remove` names isn't a live session of the account. */
export class NotItsSession extends Schema.TaggedError<
  NotItsSession,
  { readonly brand: unique symbol }
>()("LockoutsCommand.NotItsSession", {
  account: Schema.String,
  sessions: Schema.Array(Schema.String),
}) {
  override get [CliError.userMessage]() {
    const devices =
      this.sessions.length === 1 ? "isn't a signed-in device" : "aren't signed-in devices";

    return `${this.sessions.join(", ")} ${devices} of ${this.account}, so nothing changed. \`accounts show\` lists its sessions; a lock or \`sessions end\` leaves none to remove.`;
  }
}

/** `unlock --only` names a way in the account doesn't have. */
export class NotItsWay extends Schema.TaggedError<NotItsWay, { readonly brand: unique symbol }>()(
  "LockoutsCommand.NotItsWay",
  { account: Schema.String, only: Lockouts.Only },
) {
  override get [CliError.userMessage]() {
    return `${this.account} can't sign in with ${wayText(this.only)}, so nothing changed. \`accounts show\` lists its ways in.`;
  }
}

/** What an operator checks with the student before admitting `only` alone. */
const caution = (only: typeof Lockouts.Only.Type) =>
  only === "card"
    ? " Admit it only if no photo or file of the card was on a lost device."
    : only === "password"
      ? " A reset by email code stays open, so admit it only if no lost device can read the student's mail."
      : " A synced passkey may sit on a lost phone too.";

/** The way `only` names, as a sentence names it. */
const wayText = (only: typeof Lockouts.Only.Type) =>
  only === "card" ? "its Notfallkarte" : only === "password" ? "its password" : only;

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
    onSome: (lockout) => [`${account} is locked already, ${AccountReport.lockText(lockout)}.`],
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

/** Whether the account can sign in with `only`, as `accounts show` lists its ways in. */
const canSignInWith = Effect.fn("LockoutsCommand.canSignInWith")(
  function* (account: AccountLookup.Account, only: typeof Lockouts.Only.Type) {
    const { password, ways } = yield* AccountReport.of(account);

    if (only === "card") return ways.card?.signsIn === true;

    if (only === "password") return password;

    return ways.passkeys.some(({ id }) => only === `passkey:${id}`);
  },
  // Reading the key state tells a passkey link an empty PRF output made from the others.
  Effect.provide(CryptoSuite.layer),
);

const unlock = Effect.fn("LockoutsCommand.unlock")(function* (options: {
  readonly account: string;
  readonly only: Option.Option<typeof Lockouts.Only.Type>;
  readonly confirm: boolean;
}) {
  const { account } = options;
  const found = yield* AccountLookup.byId(account);
  const lockout = yield* Lockouts.find(account);

  if (Option.isNone(lockout)) return yield* Console.log(`${account} isn't locked.`);

  if (Option.isSome(options.only) && !(yield* canSignInWith(found, options.only.value))) {
    return yield* NotItsWay.make({ account, only: options.only.value });
  }

  if (!options.confirm) {
    yield* Console.log(
      `Unlocking ${account}, locked ${AccountReport.lockText(lockout.value)}, ${Option.match(
        options.only,
        {
          onNone: () => "lets every way in sign in again.",
          onSome: (only) =>
            `lets only ${wayText(only)} sign in, until \`accounts unlock\` without --only.${caution(only)}`,
        },
      )}`,
    );

    return yield* NotConfirmed.make();
  }

  if (Option.isNone(options.only)) {
    yield* Lockouts.unlock(account);

    return yield* Console.log(
      `Unlocked ${account}. Its devices sign in as before, then send what waited.`,
    );
  }

  yield* Lockouts.admitOnly(account, options.only.value);

  yield* Console.log(
    [
      `${account} now signs in only with ${wayText(options.only.value)}; every other way in still refuses.`,
      'The first of its devices that signs in this way and holds the key renews it. Once `accounts show` prints no renewal due and the student has checked "Geräte und Schlüssel", run `accounts unlock` without --only.',
    ].join("\n"),
  );
});

const remove = Effect.fn("LockoutsCommand.remove")(function* (options: {
  readonly account: string;
  readonly session: ReadonlyArray<string>;
  readonly confirm: boolean;
}) {
  const { account } = options;
  yield* AccountLookup.byId(account);

  const sessions = [...new Set(options.session)];
  const live = new Set((yield* WaysIn.devices(account, Option.none())).map(({ id }) => id));
  const unknown = sessions.filter((session) => !live.has(session));

  if (unknown.length > 0) return yield* NotItsSession.make({ account, sessions: unknown });

  const named = `${sessions.length === 1 ? "1 device" : `${sessions.length} devices`} of ${account} (${sessions.join(", ")})`;

  if (!options.confirm) {
    yield* Console.log(
      `Removing ${named} signs each out, wipes it at its next connection, and makes its key renewal due. Its passkeys and Notfallkarte stay.`,
    );

    return yield* NotConfirmed.make();
  }

  const { due } = yield* Containment.removeDevices(account, sessions).pipe(
    Effect.catchTags({
      "WaysIn.Gone": () => NotItsSession.make({ account, sessions }),
    }),
  );

  yield* Console.log(
    [
      `Removed ${named}.`,
      "Their open connections close within seconds, or at their next session check within 6 minutes if the server is reconnecting to the database. Each wipes its entries and unsent changes when it connects again, and says it was removed from the account.",
      ...(due
        ? [
            "Its key renewal is due. The first of its other devices that holds the key renews it, leaving out the removed devices and the passkey links of sessions that ended. Until then its encrypted changes wait.",
          ]
        : []),
    ].join("\n"),
  );
});

const locked = Effect.fn("LockoutsCommand.locked")(function* () {
  const lockouts = yield* Lockouts.list();

  // A school's exit deletes a locked account too, and a lock holds the 13-month day only while it
  // stands, so a forgotten lock shows both days here.
  const lines = yield* Effect.forEach(
    lockouts,
    (lockout) =>
      Effect.gen(function* () {
        const deletion = yield* AccountReport.deletionOf(lockout.account);
        const schools = yield* AccountReport.schoolsOf(lockout.account);

        return [
          `${lockout.account}  ${AccountReport.lockText(lockout)}`,
          ...Option.toArray(Option.map(deletion, AccountReport.deletionText)),
          ...Option.toArray(AccountReport.exitText(deletion, schools)),
        ].join(", ");
      }),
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
    "remove",
    {
      account,
      session: Flag.String("session").pipe(
        Flag.withDescription(
          "A session the student named as a lost device, as `accounts show` lists it. Repeat it for more",
        ),
        Flag.atLeast(1),
      ),
      confirm,
    },
    remove,
  ).pipe(
    Command.withDescription(
      "Removes devices the student named, such as a stolen phone: each signs out, wipes itself at its next connection, and gets no new key. Passkeys and the Notfallkarte stay; the student removes those in the app. Run it before `accounts lock`, which leaves no session to name",
    ),
  ),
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
  Command.make(
    "unlock",
    {
      account,
      only: Flag.String("only").pipe(
        Flag.withSchema(Schema.String.pipe(Schema.decodeTo(Lockouts.Only))),
        Flag.withDescription(
          "Admits one way in only the student holds, so their device signs in and renews first: card (if no photo of it was on the lost device), password (if no lost device can read the student's mail, since a reset by email code stays open), or passkey:<id> as `accounts show` lists it. The lock stays for every other way",
        ),
        Flag.optional,
      ),
      confirm,
    },
    unlock,
  ).pipe(Command.withDescription("Ends an account's lock, or with --only, opens it to one way in")),
  Command.make("locked", {}, locked).pipe(
    Command.withDescription(
      "Lists the locked accounts, with when and why each was locked and the one way it admits",
    ),
  ),
];

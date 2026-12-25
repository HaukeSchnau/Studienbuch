/**
 * An email address for an account that signed up without one, changing it, and taking it off again
 * (ADR 0050). Better Auth's two change routes mail and check the code. This plugin decides who may
 * ask, and writes the address together with its password, so an address always signs in with one.
 * It opens no notebook, so none of the three ends a session or renews a key.
 */
import { Accounts } from "@stu/api/Accounts";
import { DateText, School } from "@stu/core";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import {
  type APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  isAPIError,
} from "better-auth/api";
import { generateRandomString } from "better-auth/crypto";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { AccountLock } from "../account/AccountLock.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { DeletionList } from "../restore/DeletionList.ts";
import { DeletionStore } from "../restore/DeletionStore.ts";
import { Limits } from "../limits/Limits.ts";
import { CardLogins } from "./CardLogins.ts";
import { EmailCodes } from "./EmailCodes.ts";
import { Requests } from "./Requests.ts";
import { WithoutAddress } from "./WithoutAddress.ts";

export * as AccountAddress from "./AccountAddress.ts";

export interface Callbacks {
  /** Runs an effect with the server's services. A failure rejects with the error it failed with. */
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, SqlClient.SqlClient | Mail.Service>,
  ) => Promise<A>;
  readonly session: Requests.Session;
  /** `Auth`'s caps on code mails per address. */
  readonly codeMails: {
    /** Counts one to the address, or answers false for one too many. */
    readonly take: (address: string, now: number) => boolean;
    readonly giveBack: (address: string, now: number) => void;
  };
  /** Where a mail sends whoever didn't ask for the change. */
  readonly impressum: string;
  /** What opens the account's notebook besides its devices (`Auth.KeySteps`). */
  readonly openedBy: (
    account: string,
  ) => Effect.Effect<
    { readonly started: boolean; readonly card: boolean; readonly passkey: boolean },
    SqlError.SqlError,
    SqlClient.SqlClient
  >;
}

/** Routes `Auth` limits per client address, as it does every route that takes a code. */
export const limitedRoutes = [
  Accounts.requestAddressPath,
  Accounts.confirmAddressPath,
  Accounts.removeAddressPath,
];

const sameAddress = { code: Accounts.sameAddress, message: "Email is the same" };

const addressTaken = { code: Accounts.addressTaken, message: "Email already in use" };

const lastWayIn = {
  code: Accounts.lastWayIn,
  message: "Without this address the account has no way to sign in",
};

const newCardFirst = {
  code: Accounts.newCardFirst,
  message: "Without this address nothing would lead back to both the account and its notebook",
};

const noticeNotSent = {
  code: Accounts.noticeNotSent,
  message: "The old address's notice wasn't sent, so the address stays",
};

const tooManyCodes = {
  code: Accounts.tooManyCodes,
  message: "Too many codes requested within an hour",
};

/** The address a request names, as Better Auth stores it. A placeholder is none. */
const named = (address: Option.Option<string>) =>
  Option.match(
    Option.filter(address, (each) => Accounts.isAddress(each) && !Accounts.isPlaceholder(each)),
    {
      onNone: () => Requests.refused("BAD_REQUEST", Requests.invalidEmail),
      onSome: (each) => Effect.succeed(each.toLowerCase()),
    },
  );

const RemovalBody = Schema.toStandardSchemaV1(Schema.Struct({ email: Schema.String }));

/**
 * What Better Auth hashes and compares as the code of a change. It keeps the code under
 * `<current>-<new>`, which two pairs of addresses with hyphens can share, so a code would confirm
 * an address it was never mailed to. The code itself therefore names its account and address.
 */
const bound = (code: string, account: string, address: string) => `${code}:${account}:${address}`;

/** Whether the account signs in with its address and password, which come and go together. */
export const signsIn = Effect.fn("AccountAddress.signsIn")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  // Better Auth keeps a password as the account's `credential` login.
  const [password] = yield* sql`
    select 1 from auth_account where "userId" = ${account} and "providerId" = 'credential'
  `;

  return password !== undefined;
});

/**
 * What the account would lack without its address, also one that signed up with it. A card the
 * student hasn't confirmed counts for nothing. The one place that decides it.
 */
const without = Effect.fn("AccountAddress.without")(function* (
  account: string,
  openedBy: Callbacks["openedBy"],
) {
  const sql = yield* SqlClient.SqlClient;

  const passkeys = yield* sql`select 1 from auth_passkey where "userId" = ${account}`;
  const signsIn = { card: yield* CardLogins.confirmed(account), passkey: passkeys.length > 0 };

  const opens = yield* openedBy(account);

  return {
    /** Nothing else signs in. */
    noWayIn: !signsIn.card && !signsIn.passkey,
    /** Its card only opens the notebook, so it would reach no account once a passkey is lost. */
    strandedCard: opens.card && !signsIn.card,
    /** Nothing besides the devices opens the notebook, with the address or without it. */
    closedNotebook: opens.started && !opens.card && !opens.passkey,
  };
});

/**
 * Holds the account to take `address` off it, and deletes the codes for it. Answers false, and
 * deletes nothing, once the account has another address or is gone. The codes come before the
 * account's rows, as in Better Auth's password reset (`docs/internals/sign-up-locks.md`): a reset
 * that spent its code first finishes first, and one that comes later finds none.
 */
const hold = Effect.fn("AccountAddress.hold")(function* (account: string, address: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* AccountLock.alone(account);

  const [user] = yield* sql<{ readonly email: string }>`
    select email from auth_user where id = ${account}
  `;

  if (user?.email !== address) return false;

  yield* EmailCodes.drop(address);
  yield* AccountLock.hold(account, "update");

  return true;
});

/** Takes the address off the account that `hold` holds, with the password that came with it. */
const takeOff = Effect.fn("AccountAddress.takeOff")(function* (account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    delete from auth_account where "userId" = ${account} and "providerId" = 'credential'
  `;
  yield* sql`
    update auth_user
    set email = ${WithoutAddress.placeholder()}, "emailVerified" = false, "updatedAt" = now()
    where id = ${account}
  `;
});

/**
 * After a restore, takes off again the address that left the account `at` a time, with no second
 * notice. One added later stays, and one that leads back to the account, since the backup may be
 * older than the passkey or card that took its place. A closed notebook keeps none: no address
 * opens it.
 */
export const removeAgain = Effect.fn("AccountAddress.removeAgain")(function* (
  account: string,
  at: DateTime.Utc,
  openedBy: Callbacks["openedBy"],
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [user] = yield* sql<{ readonly email: string }>`
        select email from auth_user
        where id = ${account} and "updatedAt" <= ${DateTime.toDateUtc(at)}
      `;

      if (user === undefined || Accounts.isPlaceholder(user.email)) return "gone";

      if (!(yield* hold(account, user.email))) return "gone";

      const { noWayIn, strandedCard } = yield* without(account, openedBy);

      if (noWayIn || strandedCard) return "kept";
      yield* takeOff(account);

      return "removed";
    }),
  );
});

const codeMail = (to: string, code: string): Mail.Message => ({
  to,
  subject: `${code} ist dein Code für Studienbuch`,
  text: [
    "Hallo,",
    "",
    `dein Code für Studienbuch ist ${code}.`,
    "",
    `Gib ihn in der App ein, um diese E-Mail-Adresse zu deinem Konto hinzuzufügen. Er gilt ${Accounts.codeMinutes} Minuten.`,
    "",
    "Wenn du das nicht warst, kannst du diese Mail ignorieren. Ohne den Code kommt die Adresse zu keinem Konto.",
  ].join("\n"),
});

const takenMail = (to: string): Mail.Message => ({
  to,
  subject: "Deine E-Mail-Adresse bei Studienbuch",
  text: [
    "Hallo,",
    "",
    "jemand wollte diese E-Mail-Adresse zu einem Studienbuch-Konto hinzufügen. Zu ihr gibt es aber schon ein Konto. Wenn du das warst, melde dich mit dieser Adresse an oder nimm eine andere.",
    "",
    "Wenn du das nicht warst, kannst du diese Mail ignorieren.",
  ].join("\n"),
});

/** The one notice to an address that left its account, whose owner may not have asked for it. */
const leftMail = (
  to: string,
  how: "geändert" | "entfernt",
  day: string,
  impressum: string,
): Mail.Message => ({
  to,
  subject: `Deine E-Mail-Adresse bei Studienbuch wurde ${how}`,
  text: [
    "Hallo,",
    "",
    `an deinem Studienbuch-Konto steht seit dem ${day} ${how === "geändert" ? "eine andere E-Mail-Adresse" : "keine E-Mail-Adresse mehr"}. An diese Adresse schicken wir nichts mehr.`,
    "",
    `Wenn du das nicht selbst warst, schreib uns über ${impressum}.`,
  ].join("\n"),
});

/** What a request to confirm an address carries, from before its code is checked to after. */
interface Change {
  /** The account's address when the request came: a placeholder, or the one this replaces. */
  readonly current: string;
  readonly next: string;
  /** The hash of the password it sets, or none for an account that keeps its own. */
  readonly password: Option.Option<string>;
  /** Puts back the code the request used up, with `spent` more of its tries gone. */
  readonly giveCodeBack: (spent: number) => Effect.Effect<void>;
}

/** Another account took the address since Better Auth looked, and `auth_user.email` is unique. */
const isTaken = (error: SqlError.SqlError | APIError) =>
  SqlError.isSqlError(error) && error.reason._tag === "UniqueViolation";

export const make = (callbacks: Callbacks) => {
  const { run, impressum, openedBy } = callbacks;
  const changes = new WeakMap<Request, Change>();
  // A signed-in account could otherwise mail codes to any number of addresses.
  const asked = Limits.make("1 hour");
  // What takes back the counts of a request that Better Auth then refuses, as it does an address
  // `Accounts.Address` lets through.
  const counted = new WeakMap<Request, () => void>();

  /**
   * Hands the old address its notice, as the last step of the transaction that takes the address
   * off: the address goes once the mailer has the notice, and stays while no mail goes out.
   * `Mail.sendTimeout` keeps that within the transaction's idle limit. An address that takes no
   * mail gets none, or a dead mailbox could never be taken off.
   */
  const notify = Effect.fn("AccountAddress.notify")(function* (
    to: string,
    how: "geändert" | "entfernt",
  ) {
    const mail = yield* Mail.Service;
    const today = School.today(undefined, yield* Clock.currentTimeMillis);

    yield* mail.send(leftMail(to, how, DateText.dayMonthYear(today), impressum)).pipe(
      Effect.catchIf(Mail.refusedRecipient, ({ status }) =>
        Effect.logWarning("An address that left its account takes no mail").pipe(
          Effect.annotateLogs({ status }),
        ),
      ),
      Effect.catchTags({
        "Mail.SendFailed": (error) =>
          Effect.andThen(
            Effect.logError("An address stays, because its notice wasn't sent", error),
            Requests.refused("SERVICE_UNAVAILABLE", noticeNotSent),
          ),
      }),
    );
  });

  const confirm = Effect.fn("AccountAddress.confirm")(function* (account: string, change: Change) {
    const sql = yield* SqlClient.SqlClient;
    const { current, next, password, giveCodeBack } = change;

    const confirmed = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // Another device changed the address or took it off since, and its password with it.
          if (!(yield* hold(account, current))) return false;

          if (Option.isSome(password)) {
            yield* sql`
              insert into auth_account (id, "accountId", "providerId", "userId", password)
              values (${generateRandomString(32, "a-z", "A-Z", "0-9")}, ${account}, 'credential',
                ${account}, ${password.value})
              on conflict ("providerId", "accountId") do nothing
            `;
          }

          yield* sql`
            update auth_user set email = ${next}, "emailVerified" = true, "updatedAt" = now()
            where id = ${account}
          `;

          if (!Accounts.isPlaceholder(current)) {
            yield* DeletionList.note(DeletionStore.Address.make({ account }), yield* DateTime.now);
            yield* notify(current, "geändert");
          }

          return true;
        }),
      )
      .pipe(
        Effect.tapCause((cause) =>
          giveCodeBack(Option.exists(Cause.findErrorOption(cause), isTaken) ? 1 : 0),
        ),
        Effect.catchIf(isTaken, () => Requests.refused("BAD_REQUEST", addressTaken)),
      );

    if (!confirmed) return yield* Requests.refused("BAD_REQUEST", Requests.wrongCode);
  });

  // Every refusal comes before the caps, so a request that only needs a fresh sign-in doesn't use
  // up the cooldown of the one that follows it.
  const requesting = createAuthMiddleware((ctx) =>
    run(
      Effect.gen(function* () {
        const { account, session, address } = yield* Requests.caller(
          callbacks.session,
          ctx.headers,
        );

        if (yield* DemoAccounts.isDemo(account)) {
          return yield* Requests.refused("FORBIDDEN", Requests.demoRefused);
        }

        yield* Requests.fresh(account, session);
        const next = yield* named(Requests.textOf(ctx.body?.newEmail));

        if (next === address) return yield* Requests.refused("BAD_REQUEST", sameAddress);

        const now = yield* Clock.currentTimeMillis;

        if (Option.isSome(asked.blocked(account, EmailCodes.mailsPerHour, now))) {
          return yield* Requests.refused("TOO_MANY_REQUESTS", tooManyCodes);
        }

        // As for every code mail, one within the cooldown answers alike and mails nothing. A code
        // for another address stays valid meanwhile, or a student who goes back to the first
        // address within its cooldown would wait for a mail that never comes.
        if (!callbacks.codeMails.take(next, now)) return { success: true };

        asked.add(account, now);

        if (ctx.request !== undefined) {
          counted.set(ctx.request, () => {
            callbacks.codeMails.giveBack(next, now);
            asked.giveBack(account, now);
          });
        }

        const sql = yield* SqlClient.SqlClient;
        const [taken] = yield* sql`select 1 from auth_user where email = ${next}`;

        if (taken === undefined) return undefined;

        // Better Auth would mail nothing and answer the same, and the student would wait for a
        // code that never comes. Only the inbox's owner learns that the address has an account.
        const mail = yield* Mail.Service;

        yield* mail.send(takenMail(next)).pipe(
          Effect.catchTags({
            "Mail.SendFailed": (error) =>
              Effect.logError("A taken address's notice wasn't sent", error),
          }),
        );

        return { success: true };
      }),
    ),
  );

  const requested = createAuthMiddleware((ctx) => {
    if (ctx.request !== undefined && isAPIError(ctx.context.returned)) counted.get(ctx.request)?.();

    return Promise.resolve();
  });

  const confirming = createAuthMiddleware((ctx) =>
    run(
      Effect.gen(function* () {
        const { account, address: current } = yield* Requests.caller(
          callbacks.session,
          ctx.headers,
        );

        const next = yield* named(Requests.textOf(ctx.body?.newEmail));

        // A retry after a lost answer: the code confirmed the address already.
        if (next === current) return { success: true };

        const { internalAdapter: rows, password: passwords } = ctx.context;

        const keeps = yield* signsIn(account);
        const sent = Requests.textOf(ctx.body?.password);
        // Checked before the code, so a password that won't do doesn't use the code up.
        const problem = keeps ? undefined : Requests.lengthProblem(sent, passwords.config);

        if (problem !== undefined) return yield* Requests.refused("BAD_REQUEST", problem);

        const code = yield* EmailCodes.find(rows, `change-email-otp-${current}-${next}`);

        const password = yield* sent.pipe(
          Option.filter(() => !keeps),
          Option.map((value) => Effect.promise(() => passwords.hash(value))),
          Effect.transposeOption,
        );

        if (ctx.request !== undefined) {
          changes.set(ctx.request, {
            current,
            next,
            password,
            giveCodeBack: (spent) => EmailCodes.giveBack(rows, code, spent),
          });
        }

        return Option.match(Requests.textOf(ctx.body?.otp), {
          onNone: () => undefined,
          onSome: (otp) => ({
            context: { body: { ...ctx.body, otp: bound(otp, account, next) } },
          }),
        });
      }),
    ),
  );

  // Better Auth's own refusal of a taken address, after a right code, carries no code to know it by.
  const confirmed = createAuthMiddleware((ctx) => {
    const { returned } = ctx.context;

    return isAPIError(returned) && returned.body?.message === addressTaken.message
      ? run(Requests.refused("BAD_REQUEST", addressTaken))
      : Promise.resolve();
  });

  const removeAddress = createAuthEndpoint(
    Accounts.removeAddressPath,
    { method: "POST", body: RemovalBody, requireHeaders: true },
    (ctx) =>
      run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { account, session } = yield* Requests.caller(callbacks.session, ctx.headers);

          if (yield* DemoAccounts.isDemo(account)) {
            return yield* Requests.refused("FORBIDDEN", Requests.demoRefused);
          }

          const address = yield* named(Option.some(ctx.body.email));

          yield* sql.withTransaction(
            Effect.gen(function* () {
              // A retry after a lost answer, which leaves an address added since alone.
              if (!(yield* hold(account, address))) return;

              // Under the lock, so a reset that ended the session meanwhile counts.
              yield* Requests.fresh(account, session);

              const { noWayIn, strandedCard, closedNotebook } = yield* without(account, openedBy);

              if (strandedCard || closedNotebook) {
                return yield* Requests.refused("BAD_REQUEST", newCardFirst);
              }

              if (noWayIn) return yield* Requests.refused("BAD_REQUEST", lastWayIn);

              yield* takeOff(account);
              yield* DeletionList.note(
                DeletionStore.Address.make({ account }),
                yield* DateTime.now,
              );
              yield* notify(address, "entfernt");
            }),
          );

          return { success: true };
        }),
      ),
  );

  return {
    /** The code of a change, for Better Auth's `generateOTP`, which makes every other one itself. */
    code: (address: string, context: GenericEndpointContext | undefined) => {
      const account = context?.context.session?.user.id;

      return account === undefined
        ? undefined
        : bound(generateRandomString(6, "0-9"), account, address);
    },
    /** Mails the code `code` made. */
    sendCode: (address: string, code: string) =>
      run(
        Effect.flatMap(Mail.Service, (mail) =>
          mail.send(codeMail(address, code.slice(0, code.indexOf(":")))),
        ).pipe(Effect.tapError((error) => Effect.logError("An address's code wasn't sent", error))),
      ),
    /**
     * Writes the change `request` asked for once Better Auth checked its code, or answers none for
     * a sign-up's confirmation.
     */
    confirm: (account: string, request: Request | undefined) =>
      Option.map(
        Option.fromUndefinedOr(request === undefined ? undefined : changes.get(request)),
        (change) => run(confirm(account, change)),
      ),
    plugin: {
      id: "studienbuch-account-address",
      endpoints: { removeAddress },
      hooks: {
        before: [
          {
            matcher: (context) => context.path === Accounts.requestAddressPath,
            handler: requesting,
          },
          {
            matcher: (context) => context.path === Accounts.confirmAddressPath,
            handler: confirming,
          },
        ],
        after: [
          {
            matcher: (context) => context.path === Accounts.requestAddressPath,
            handler: requested,
          },
          {
            matcher: (context) => context.path === Accounts.confirmAddressPath,
            handler: confirmed,
          },
        ],
      },
    } satisfies BetterAuthPlugin,
  };
};

/** What `make` answers, which `Auth.options` wires into Better Auth. */
export type AccountAddress = ReturnType<typeof make>;

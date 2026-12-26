import { passkey } from "@better-auth/passkey";
import { Accounts } from "@stu/api/Accounts";
import { Keys } from "@stu/api/Keys";
import { Access } from "@stu/api/Access";
import { DateText, School, Studienbuch } from "@stu/core";
import { Ports, type Spaces, SyncServer, type SyncWriter } from "@stu/sync/server";
import { System } from "@stu/api/System";
import type { GenericEndpointContext } from "better-auth";
import { type AuthContext, type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { bearer, emailOTP } from "better-auth/plugins";
import { serializeSignedCookie } from "better-call";
import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as FiberSet from "effect/FiberSet";
import * as Cookies from "effect/http/Cookies";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as RcMap from "effect/RcMap";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { AccountLock } from "../account/AccountLock.ts";
import { Deletion } from "../account/Deletion.ts";
import { InactiveAccounts } from "../account/InactiveAccounts.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { Limits } from "../limits/Limits.ts";
import { ContentSecurityPolicy } from "../routes/ContentSecurityPolicy.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { AccountAddress } from "./AccountAddress.ts";
import { EmailCodes } from "./EmailCodes.ts";
import { Lockouts } from "./Lockouts.ts";
import { NativeApps } from "./NativeApps.ts";
import { PasswordNotice } from "./PasswordNotice.ts";
import { Requests } from "./Requests.ts";
import { Sessions } from "./Sessions.ts";
import { WithoutAddress } from "./WithoutAddress.ts";

export * as Auth from "./Auth.ts";

const challengeCookie = "passkey_challenge";

const day = 24 * 60 * 60;

export interface Settings {
  /** Better Auth's base URL, and the web origin passkeys are bound to. */
  readonly publicUrl: string;
  readonly secret: Redacted.Redacted;
  /** The environment's own host, which every passkey of this environment belongs to. */
  readonly rpId: string;
  readonly nativeApps: NativeApps.Apps;
  /** Better Auth's own scrypt when absent, which every stored password was hashed with. */
  readonly password?: Hasher | undefined;
}

/**
 * What a confirmation's password step found: "gone" for an account deleted since Better Auth
 * looked it up, such as a sign-up `Expiry` ended.
 */
export type Proven = "proven" | "other password" | "gone";

/** How Better Auth hashes a password and checks one against a stored hash. */
export type Hasher = Pick<AuthContext["password"], "hash" | "verify">;

type KeyStep<A = void> = (
  account: string,
) => Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient>;

/** A key step that also hears the SHA-256 of each ended session's token, and whose step it was. */
type EndedStep = (
  account: string,
  ended?: ReadonlyArray<string>,
  by?: string | null,
) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>;

/**
 * What a change to the account's ways in does to its keys or asks of them, as `KeyStore` names it.
 * Keys may import auth but not the reverse, so `main.ts` hands them in.
 */
export interface KeySteps {
  /** Devices that ended may hold the root key, so a renewal is due, which keeps their token hashes. */
  readonly removed: EndedStep;
  /** Every passkey of the account went, so its passkey links go too, in the caller's transaction. */
  readonly passkeysDeleted: KeyStep;
  /** What opens the notebook besides the account's devices, once it `started` a key. */
  readonly openedBy: KeyStep<{
    readonly started: boolean;
    readonly card: boolean;
    readonly passkey: boolean;
  }>;
  /** A device replaced its session `from` with `to`, both live, and keeps the links it made. */
  readonly sessionReplaced: (
    account: string,
    sessions: { readonly from: string; readonly to: string },
  ) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>;
}

export interface Callbacks {
  readonly sendCode: (email: string, code: string) => Promise<void>;
  /** Starts a reset for `email` after the answer. */
  readonly requestReset: (email: string) => void;
  /**
   * A sign-up starts with an access code: the reservation from `Access.redeem` pays for one, and
   * `signedUp` keeps or returns that payment.
   */
  readonly signingUp: (reservation: string) => Promise<boolean>;
  /**
   * The sign-up for `email` went through, also as Better Auth's stand-in answer for a known
   * address, or Better Auth refused it. Keeps the password `signUpPassword` hashed for `request`
   * with the reservation.
   */
  readonly signedUp: (
    reservation: string,
    email: Option.Option<string>,
    request: Request | undefined,
  ) => Promise<void>;
  /**
   * Hashes the password a sign-up names, for `signedUp` to keep, and answers the one the account
   * holds until its address is confirmed, which nobody knows.
   */
  readonly signUpPassword: (request: Request | undefined, password: string) => Promise<string>;
  /** Better Auth answered a sign-up of an address that already has an account, and did nothing. */
  readonly signedUpAgain: (email: string, confirmed: boolean) => Promise<void>;
  /**
   * Keeps what a confirmation request carries, for `proven`: its password, its reservation and
   * its code.
   */
  readonly proving: (request: Request, email: string, password: string) => Promise<void>;
  /**
   * The request's code was right: confirms the address with its password, ends the account's
   * sessions and passkeys and admits it to the school of the device's reservation. Gives the code
   * back, with one try less, for another password than the sign-up with that reservation chose.
   * Rejects a request without one, and, with the code back, one that failed.
   */
  readonly proven: (account: string, request: Request | undefined) => Promise<Proven>;
  /** Better Auth deleted the session, for `request` where a request of a device's did. */
  readonly sessionDeleted: (
    session: { readonly id: string; readonly token: string },
    request: Request | undefined,
  ) => void;
  /** Ends a new session and rejects when its account's lock doesn't admit `way` (`Lockouts`). */
  readonly sessionCreated: (
    session: { readonly userId: string; readonly token: string },
    way: Lockouts.Way,
  ) => Promise<void>;
  /** A sign-out names the token of the session that replaces its own (`Accounts.SignOut`). */
  readonly signingOut: (headers: Headers | undefined, replacedBy: string) => Promise<void>;
  /**
   * `request` set a new password, which ended the account's other sessions (`KeySteps.removed`) and
   * a change of its address that waits for its code, and the address hears so. `session` is the one
   * the change began, which a reset doesn't.
   */
  readonly passwordChanged: (
    account: string,
    request: Request | undefined,
    session: string | null,
  ) => Promise<void>;
  /** Whether the request's session belongs to a demo account. */
  readonly isDemo: (headers: Headers | undefined) => Promise<boolean>;
  readonly isDemoAddress: (email: string) => Promise<boolean>;
  readonly log: (level: "debug" | "info" | "success" | "warn" | "error") => void;
  readonly withoutAddress: WithoutAddress.Callbacks;
  readonly accountAddress: AccountAddress.AccountAddress;
}

// Routes `limited` limits instead of Better Auth, each with a ceiling per client address. A code
// request and a password count per address, and a code gets Better Auth's five tries.
const limitedRoutes = new Set([
  "/sign-up/email",
  "/sign-in/email",
  "/change-password",
  "/send-verification-email",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  ...WithoutAddress.limitedRoutes,
  ...AccountAddress.limitedRoutes,
]);

// A sign-up or confirmation that did its work for a reservation of a code gives its client's count
// back, so a year group behind one address spends the ceiling on its failures.
const reservedRoutes = new Set([
  "/sign-up/email",
  "/email-otp/verify-email",
  ...WithoutAddress.reservedRoutes,
]);

const passwordRoutes = new Set(["/sign-in/email", "/change-password"]);

// Routes the `before` hook refuses by the declared route, as `disabledPaths` compares the request's
// spelling. The first two only end on Better Auth's `/error` page. A login, a passkey or another
// device's session goes only through `WaysIn.remove` and `AccountAddress`, which count the last way
// in under the account's lock, and renew the root key where the way in opened it (ADR 0043).
const closedRoutes = new Set([
  "/callback/:id",
  "/reset-password/:token",
  "/passkey/delete-passkey",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/unlink-account",
]);

const decodeAssertion = Schema.decodeUnknownOption(
  Schema.Struct({ response: Schema.Struct({ id: Schema.String }) }),
);

/**
 * How Better Auth made a session, by the endpoint whose context its hook gets (`Lockouts.Way`):
 * the route Better Auth declared, not the request's spelling. The passkey plugin finds the passkey
 * by the credential the request names, and makes the session for that passkey's account.
 */
const wayOf = (
  context: { readonly path?: string | undefined; readonly body?: unknown } | null,
): Lockouts.Way => {
  switch (context?.path) {
    case "/sign-in/email":
      return Lockouts.Way.Password();
    case Accounts.cardSignInPath:
      return Lockouts.Way.Card();
    case "/change-password":
      return Lockouts.Way.NewPassword();
    case "/passkey/verify-authentication":
      return Option.match(decodeAssertion(context?.body), {
        onNone: () => Lockouts.Way.Other(),
        onSome: ({ response }) => Lockouts.Way.Passkey({ credentialId: response.id }),
      });
    case undefined:
    default:
      return Lockouts.Way.Other();
  }
};

/** What `auth_session.way` keeps of it (`FreshSignIn.isFresh`). */
const wayName = Lockouts.Way.$match({
  Password: () => "password",
  NewPassword: () => "password",
  Card: () => "card",
  Passkey: () => "passkey",
  Other: () => "other",
});

/** A column of ours that no request sets and no answer carries. */
const serverOnly = <const Type extends "string" | "date" | "boolean">(type: Type) => ({
  type,
  required: false,
  input: false,
  returned: false,
});

/** Better Auth's configuration without its database. `AuthTables.test.ts` reads its tables. */
export const options = (settings: Settings, callbacks: Callbacks) => {
  // Through Better Auth's own adapter, so it joins the transaction that sets the password. A second
  // connection could wait for a lock that transaction's sessions hold, which PostgreSQL can't see.
  const noteReset = (context: GenericEndpointContext | null) => {
    if (context?.path !== "/email-otp/reset-password") return Promise.resolve();

    const { internalAdapter } = context.context;
    const email = emailIn(context.body).toLowerCase();

    return internalAdapter.findUserByEmail(email).then((found) =>
      found === null
        ? undefined
        : internalAdapter
            .updateUserByEmail(email, {
              passwordResetAt: DateTime.toDateUtc(DateTime.nowUnsafe()),
              // Better Auth would set it to now, but it says since when the account has its address
              // (`AccountAddress.removeAgain`).
              updatedAt: found.user.updatedAt,
            })
            .then(() => undefined),
    );
  };

  return {
    appName: "Studienbuch",
    baseURL: settings.publicUrl,
    basePath: Accounts.path,
    secret: Redacted.value(settings.secret),
    telemetry: { enabled: false },
    logger: { level: "warn", log: callbacks.log },
    // Better Auth would limit only when NODE_ENV is "production"; one build serves every environment.
    // It keys a limit on the client's address and counts on until the route goes quiet for a whole
    // window, which a school's network never does, so `limited` takes these routes.
    rateLimit: {
      enabled: true,
      customRules: Object.fromEntries(
        Array.from(limitedRoutes, (route) => [route, false] as const),
      ),
    },
    advanced: {
      // Better Auth turns both checks off when it thinks it runs in a test (`TEST`, `NODE_ENV`).
      disableOriginCheck: false,
      disableCSRFCheck: false,
      // Deleting many rows reports each one to the `delete` hooks, but reads at most this many. An
      // account's sessions must all reach the resolver when it signs out everywhere.
      database: { defaultFindManyLimit: 100_000 },
    },
    user: {
      modelName: "auth_user",
      additionalFields: { passwordResetAt: serverOnly("date") },
    },
    // A session lasts 90 days and renews with use, at most once a day (D27). Adding a passkey
    // needs a sign-in as recent as adding a key wrapper does (ADR 0025).
    session: {
      modelName: "auth_session",
      expiresIn: 90 * day,
      updateAge: day,
      freshAge: Keys.freshSignInMinutes * 60,
      additionalFields: { way: serverOnly("string") },
    },
    account: { modelName: "auth_account", additionalFields: { used: serverOnly("boolean") } },
    verification: { modelName: "auth_verification" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      // Open everywhere, and the `before` hook lets in only a sign-up with a reservation.
      disableSignUp: false,
      minPasswordLength: Accounts.minPasswordLength,
      // A forgotten password may be a stolen one, so the reset ends every session of the account.
      // A thief's passkey stays; the reset mail lists the account's passkeys instead.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: ({ user }, request) => callbacks.passwordChanged(user.id, request, null),
      password: settings.password,
      onExistingUserSignUp: ({ user }) => callbacks.signedUpAgain(user.email, user.emailVerified),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      // The code signs the device in, so it may only ever confirm an address once.
      autoSignInAfterVerification: true,
      // Runs once the code is checked, and confirms the address, its password and the admission in
      // one transaction, so no password set before the proof survives it. The confirming device
      // names its own reservation, so a later sign-up of the address by someone else can't choose
      // the school. An address added to an account confirms here too, and ends nothing it has.
      beforeEmailVerification: (user, request) =>
        Option.getOrElse(callbacks.accountAddress.confirm(user.id, request), () =>
          user.emailVerified
            ? // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
              Promise.reject(APIError.from("BAD_REQUEST", alreadyConfirmed))
            : callbacks.proven(user.id, request).then((outcome) =>
                outcome === "proven"
                  ? undefined
                  : // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
                    Promise.reject(
                      outcome === "gone"
                        ? APIError.from("BAD_REQUEST", accountGone)
                        : APIError.from("UNAUTHORIZED", otherPassword),
                    ),
              ),
        ),
    },
    hooks: {
      // A new password ends the session on every other device, whatever the request asks for. A
      // reset request answers at once and runs in `requestReset`, after the rate limit, so known
      // and unknown addresses take the same time.
      before: createAuthMiddleware((context) => {
        if (closedRoutes.has(context.path)) {
          // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
          return Promise.reject(new APIError("NOT_FOUND"));
        }

        // Before Better Auth deletes the session, whose links the replacing one takes over.
        if (context.path === "/sign-out") {
          const { replacedBy } = Option.getOrElse(decodeSignOut(context.body), () => ({
            replacedBy: undefined,
          }));

          return replacedBy === undefined
            ? Promise.resolve()
            : callbacks.signingOut(context.headers, replacedBy);
        }

        // Every tester and App Review share a demo account, so none of them may change its
        // password (D98).
        if (context.path === "/change-password") {
          return callbacks.isDemo(context.headers).then((demo) =>
            demo
              ? // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
                Promise.reject(APIError.from("FORBIDDEN", Requests.demoRefused))
              : { context: { body: { ...context.body, revokeOtherSessions: true } } },
          );
        }

        // A reset ends every session too. Its code answers as a wrong one, whenever it was mailed,
        // and only after the password's length, which Better Auth checks alike for every address.
        if (
          context.path === "/email-otp/reset-password" &&
          Requests.lengthProblem(
            Requests.textOf(context.body?.password),
            context.context.password.config,
          ) === undefined
        ) {
          return callbacks.isDemoAddress(emailIn(context.body)).then((demo) =>
            demo
              ? // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
                Promise.reject(APIError.from("BAD_REQUEST", Requests.wrongCode))
              : undefined,
          );
        }

        if (context.path === "/sign-up/email") {
          const reservation = context.headers?.get(Access.reservationHeader) ?? null;

          return (
            reservation === null ? Promise.resolve(false) : callbacks.signingUp(reservation)
          ).then((allowed) => {
            if (!allowed) {
              // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
              return Promise.reject(APIError.from("BAD_REQUEST", Requests.reservationRefused));
            }

            // Anyone may sign up any address, so the password a sign-up names counts only once the
            // address's code confirms it. Until then the account holds one nobody knows. A
            // password Better Auth would refuse stays, so it answers with its own error.
            const password = Requests.textOf(context.body?.password);

            return Option.isSome(password) &&
              Requests.lengthProblem(password, context.context.password.config) === undefined
              ? callbacks.signUpPassword(context.request, password.value).then((throwaway) => ({
                  context: { body: { ...context.body, password: throwaway } },
                }))
              : undefined;
          });
        }

        if (context.path === "/email-otp/verify-email") {
          const password = Requests.textOf(context.body?.password);
          const problem = Requests.lengthProblem(password, context.context.password.config);
          const request = context.request;

          if (problem !== undefined || Option.isNone(password) || request === undefined) {
            // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
            return Promise.reject(
              APIError.from("BAD_REQUEST", problem ?? Requests.passwordRequired),
            );
          }

          return callbacks
            .proving(request, emailIn(context.body), password.value)
            .then(() => undefined);
        }

        return Promise.resolve(
          context.path === "/email-otp/request-password-reset"
            ? Option.match(decodeAddress(context.body), {
                // Not an address: the same answer, and nothing starts.
                onNone: () => context.json({ success: true }),
                onSome: ({ email }) => {
                  callbacks.requestReset(email);

                  return context.json({ success: true });
                },
              })
            : undefined,
        );
      }),
      // After-hooks run for refused calls too, with the error as `returned`. Better Auth answers a
      // known address with an account that doesn't exist, which counts like a real one.
      after: createAuthMiddleware((context) => {
        // Better Auth changes the password and ends the sessions in a transaction on its own pool,
        // which no Effect joins, so the renewal is due right after its commit. A reset's comes from
        // `onPasswordReset`. The new session is there only when the change went through.
        if (context.path === "/change-password") {
          const changed = context.context.newSession;

          return changed === null
            ? Promise.resolve()
            : callbacks.passwordChanged(changed.user.id, context.request, changed.session.id);
        }

        const reservation = context.headers?.get(Access.reservationHeader) ?? null;

        if (context.path !== "/sign-up/email" || reservation === null) return Promise.resolve();

        const created = decodeSignedUp(context.context.returned);

        return callbacks.signedUp(
          reservation,
          Result.isSuccess(created) ? Option.some(created.success.user.email) : Option.none(),
          context.request,
        );
      }),
    },
    databaseHooks: {
      user: {
        // The display name lives in the encrypted notebook only (architecture.md, C9).
        create: { before: () => Promise.resolve({ data: { name: "", image: null } }) },
        // `AccountAddress` wrote the address already, under the account's lock. Better Auth's own
        // write comes after that lock, and could undo another device's change in between.
        update: {
          before: (_, context) => Promise.resolve(context?.path !== Accounts.confirmAddressPath),
        },
      },
      // Before the new password itself, so no sign-in with it comes first.
      account: {
        create: { before: (_, context) => noteReset(context) },
        update: { before: (_, context) => noteReset(context) },
      },
      session: {
        // The privacy claim lists what the server sees, and a client's IP address isn't on it.
        // Every way in makes its session here. A lock is checked once the session exists, so a
        // sign-in racing the lock either finds it or has its session ended by it.
        create: {
          before: (_, context) =>
            Promise.resolve({ data: { ipAddress: null, way: wayName(wayOf(context)) } }),
          after: (session, context) => callbacks.sessionCreated(session, wayOf(context)),
        },
        delete: {
          after: (session, context) =>
            Promise.resolve(callbacks.sessionDeleted(session, context?.request)),
        },
      },
    },
    // Flows Studienbuch doesn't offer. A verification code reaches only an unconfirmed address,
    // through `/send-verification-email`; a reset code only sets a password. `/forget-password/
    // email-otp` is Better Auth's deprecated copy of `/email-otp/request-password-reset`. A token
    // never leaves its device, so `/list-sessions` waits for the device list.
    disabledPaths: [
      // Each would check a password past `limited`, and the app uses neither.
      "/verify-password",
      "/delete-user",
      "/verify-email",
      "/update-user",
      "/list-sessions",
      "/email-otp/send-verification-otp",
      "/email-otp/check-verification-otp",
      "/sign-in/email-otp",
      "/forget-password/email-otp",
      // There is no OAuth provider, and reset links are codes, so nothing redirects to `/error`.
      "/sign-in/social",
      "/link-social",
      "/error",
    ],
    plugins: [
      // Devices hold the signed token from `set-auth-token`, which a raw token from a dump can't be.
      bearer({ requireSignature: true }),
      emailOTP({
        overrideDefaultEmailVerification: true,
        disableSignUp: true,
        otpLength: 6,
        expiresIn: Accounts.codeMinutes * 60,
        allowedAttempts: 5,
        // `AccountAddress` decides who may, and an account without an address has no inbox to ask.
        changeEmail: { enabled: true, verifyCurrentEmail: false },
        generateOTP: ({ email, type }, context) =>
          type === "change-email" ? callbacks.accountAddress.code(email, context) : undefined,
        // Keyed, because six digits hash back in milliseconds from a plain SHA-256.
        storeOTP: { hash: (otp) => keyedHash(settings.secret, `studienbuch.otp.v1:${otp}`) },
        // Reset codes go out from `requestReset`, which never calls Better Auth's reset request.
        sendVerificationOTP: ({ email, otp, type }) =>
          type === "email-verification"
            ? callbacks.sendCode(email, otp)
            : type === "change-email"
              ? callbacks.accountAddress.sendCode(email, otp)
              : Promise.resolve(),
      }),
      passkey({
        rpID: settings.rpId,
        rpName: "Studienbuch",
        origin: [
          new URL(settings.publicUrl).origin,
          ...NativeApps.androidOrigins(settings.nativeApps),
        ],
        // The PRF unlock needs user verification on every ceremony (recovery.md, section 4). The
        // passkey patch in `patches/` makes Better Auth apply this to sign-in and to both checks.
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        advanced: { webAuthnChallengeCookie: challengeCookie },
        schema: { passkey: { modelName: "auth_passkey" } },
        registration: WithoutAddress.registration(callbacks.withoutAddress.run),
      }),
      WithoutAddress.plugin(callbacks.withoutAddress),
      callbacks.accountAddress.plugin,
    ],
  } satisfies BetterAuthOptions;
};

const alreadyConfirmed = { code: "EMAIL_ALREADY_VERIFIED", message: "Email already verified" };

const decodeSignedUp = Schema.decodeUnknownResult(
  Schema.Struct({ user: Schema.Struct({ email: Schema.String }) }),
);

// What Better Auth answers a code for an address without an account, which reaches the device as
// a wrong code (`sameAnswerForBadCodes`).
const accountGone = { code: "USER_NOT_FOUND", message: "User not found" };

const accountLocked = { code: Accounts.locked, message: "Account locked" };

// Sign-in's code, which the app one release back already words as a wrong password.
const otherPassword = {
  code: "INVALID_EMAIL_OR_PASSWORD",
  message: "No sign-up of this address chose this password",
};

/** A request body's `email` as sent, or nothing for Better Auth to refuse later. */
const emailIn = (body: { readonly email?: unknown } | undefined) =>
  Option.getOrElse(Requests.textOf(body?.email), () => "");

/** `AUTH_SECRET` is shorter than 32 bytes. Better Auth would fall back to a public default. */
export class WeakSecret extends Schema.TaggedError<WeakSecret, { readonly brand: unique symbol }>()(
  "Auth.WeakSecret",
  {},
) {}

/** `PASSKEY_RP_ID` isn't `PUBLIC_URL`'s host, so no passkey of this environment would work. */
export class ForeignRpId extends Schema.TaggedError<
  ForeignRpId,
  { readonly brand: unique symbol }
>()("Auth.ForeignRpId", { rpId: Schema.String, host: Schema.String }) {}

/**
 * A session check got no answer from Better Auth: its deadline passed, or its database gave none,
 * such as behind a lock on the session table or while both connections of its pool wait. A defect,
 * as Better Auth's rejected promise is, which a call answers with `Busy.TryAgain`.
 */
export class SessionCheckTimedOut extends Schema.TaggedError<
  SessionCheckTimedOut,
  { readonly brand: unique symbol }
>()("Auth.SessionCheckTimedOut", {}) {}

/** Better Auth's database gave up on a lock, a statement or a deadlock. */
const gaveUp = Schema.is(
  Schema.Struct({
    cause: Schema.Struct({ code: Schema.Literals(["55P03", "57014", "40P01"]) }),
  }),
);

/** No connection of Better Auth's pool came free in time, in `pg-pool`'s own words. */
const noConnection = Schema.is(
  Schema.Struct({
    cause: Schema.Struct({
      message: Schema.Literals([
        "timeout exceeded when trying to connect",
        "Connection terminated due to connection timeout",
      ]),
    }),
  }),
);

/** Better Auth renewed the session just as something else deleted it. */
const isGone = Schema.is(Schema.Struct({ statusCode: Schema.Literal(401) }));

/** The server is no development or preview server, or the seed didn't make the account. */
export class NotDemo extends Schema.TaggedError<NotDemo, { readonly brand: unique symbol }>()(
  "Auth.NotDemo",
  { accountId: Schema.String },
) {}

/** An operator locked the account (`Lockouts`), so it gets no session. */
export class Locked extends Schema.TaggedError<Locked, { readonly brand: unique symbol }>()(
  "Auth.Locked",
  { accountId: Schema.String },
) {}

/** Whether Better Auth refused a session because its account is locked (`sessionCreated`). */
const isLockedRefusal = Schema.is(
  Schema.Struct({ body: Schema.Struct({ code: Schema.Literal(Accounts.locked) }) }),
);

const codeMail = (to: string, code: string): Mail.Message => ({
  to,
  subject: `${code} ist dein Code für Studienbuch`,
  text: [
    "Hallo,",
    "",
    `dein Code für Studienbuch ist ${code}.`,
    "",
    `Gib ihn in der App ein, um deine E-Mail-Adresse zu bestätigen. Er gilt ${Accounts.codeMinutes} Minuten.`,
    "",
    "Wenn du gerade kein Konto anlegst, kannst du diese Mail ignorieren.",
  ].join("\n"),
});

const Address = Schema.Struct({ email: Accounts.Address });

const decodeAddress = Schema.decodeUnknownOption(Address);
const decodeSignOut = Schema.decodeUnknownOption(Accounts.SignOut);

const text = new TextEncoder();

/** HMAC-SHA-256 under `AUTH_SECRET`, as base64url. */
const keyedHash = (secret: Redacted.Redacted, value: string) =>
  crypto.subtle
    .importKey(
      "raw",
      text.encode(Redacted.value(secret)),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    )
    .then((key) => crypto.subtle.sign("HMAC", key, text.encode(value)))
    .then((signature) => Base64Url.encode(new Uint8Array(signature)));

/** What a confirmation request carries, from before its code is checked to after. */
interface Proof {
  readonly reservation: Option.Option<string>;
  readonly password: Redacted.Redacted;
  readonly hash: string;
  /** The code row the request will use up, to give back if the password is wrong. */
  readonly code: Option.Option<EmailCodes.Stored>;
}

/** Wrong passwords per address in `Limits.clientWindow`, after which its password checks wait. */
const wrongPasswords = 10;

// What Better Auth answers a wrong password with, at sign-in and when changing it.
const wrongPasswordCodes = new Set(["INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD"]);

/**
 * What `decode` reads from a request's or answer's JSON body. It reads a copy, so Better Auth or the
 * client still gets the body.
 */
const peek = <A>(message: Request | Response, decode: (json: string) => Option.Option<A>) =>
  Effect.map(
    Effect.option(Effect.tryPromise(() => message.clone().text())),
    Option.flatMap(decode),
  );

const isWrongPassword = (response: Response) =>
  response.status === 400 || response.status === 401
    ? Effect.map(
        peek(response, decodeErrorCode),
        Option.exists(({ code }) => wrongPasswordCodes.has(code)),
      )
    : Effect.succeed(false);

// Better Auth's answer to a code request, which a capped one gets too, so it tells nothing.
const codeRequests = new Map<string, object>([
  ["/send-verification-email", { status: true }],
  ["/email-otp/request-password-reset", { success: true }],
]);

// Better Auth's own answer when it limits, which the app shows as "Zu viele Versuche".
const tooMany = (seconds: number) =>
  Response.json(
    { message: "Too many requests. Please try again later." },
    { status: 429, headers: { "x-retry-after": String(seconds) } },
  );

/** The lower-cased address a request's JSON body names, if it names one. */
const addressIn = (request: Request) =>
  Effect.map(
    peek(request, decodeAddressJson),
    Option.map(({ email }) => email.toLowerCase()),
  );

const decodeAddressJson = Schema.decodeUnknownOption(Schema.fromJsonString(Address));

/** A sign-up's `email`, also one longer than `Accounts.Address` allows, which Better Auth takes. */
const decodeEmailJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ email: Schema.String })),
);

/** The content types Better Auth reads as JSON, by better-call's own test. */
const jsonContentType = /^application\/([a-z0-9.+-]*\+)?json/iu;

// Shaped like Better Auth's own answer to a content type it doesn't read.
const notJson = () =>
  Response.json(
    { code: "UNSUPPORTED_MEDIA_TYPE", message: "A sign-up's body is JSON" },
    { status: 415 },
  );

const dateOf = (date: DateTime.Utc) =>
  DateText.dayMonthYear(School.today(undefined, DateTime.toEpochMillis(date)));

/** "am 3.11.2026, am 5.11.2026 und am 7.11.2026" */
const days = (dates: ReadonlyArray<DateTime.Utc>) => {
  const each = dates.map((date) => `am ${dateOf(date)}`);

  return each.length < 2 ? each.join("") : `${each.slice(0, -1).join(", ")} und ${each.at(-1)}`;
};

// A new password leaves passkeys alone, the student's own unlock among them. So the mail names
// them, and a stranger's stands out.
const passkeyLines = (created: ReadonlyArray<DateTime.Utc>, impressum: string) =>
  created.length === 0
    ? []
    : [
        "",
        created.length === 1
          ? `Auf deinem Konto ist 1 Passkey eingerichtet, angelegt ${days(created)}.`
          : `Auf deinem Konto sind ${created.length} Passkeys eingerichtet, angelegt ${days(created)}.`,
        "Ein neues Passwort ändert daran nichts. Wenn du einen davon nicht selbst angelegt hast, kann sich jemand anderes damit anmelden. Schreib uns dann über " +
          `${impressum}.`,
      ];

const resetMail = (
  to: string,
  code: string,
  passkeys: ReadonlyArray<DateTime.Utc>,
  impressum: string,
): Mail.Message => ({
  to,
  subject: `${code} ist dein Code für ein neues Passwort`,
  text: [
    "Hallo,",
    "",
    "wir haben eine Anfrage bekommen, dein Studienbuch-Passwort zurückzusetzen.",
    `Dein Code ist ${code}.`,
    "",
    `Gib ihn in der App ein und setze ein neues Passwort. Er gilt ${Accounts.codeMinutes} Minuten.`,
    ...passkeyLines(passkeys, impressum),
    "",
    "Wenn du das nicht angefordert hast, kannst du diese Mail ignorieren. Dein Passwort bleibt dann unverändert.",
  ].join("\n"),
});

const confirmInsteadMail = (to: string, code: string): Mail.Message => ({
  to,
  subject: `${code} ist dein Code für Studienbuch`,
  text: [
    "Hallo,",
    "",
    "wir haben eine Anfrage bekommen, dein Studienbuch-Passwort zurückzusetzen. Deine E-Mail-Adresse ist aber noch nicht bestätigt, darum gibt es noch kein Passwort.",
    `Dein Code ist ${code}. Er gilt ${Accounts.codeMinutes} Minuten.`,
    "",
    // "Passwort vergessen?", where the student asked for it, takes no such code.
    "Gib ihn dort ein, wo du dein Konto angelegt hast. Siehst du das Feld nicht mehr, leg dein Konto mit dem Zugangscode noch einmal an.",
    "",
    "Wenn du das nicht angefordert hast, kannst du diese Mail ignorieren.",
  ].join("\n"),
});

// Better Auth counts wrong tries and expiry only where a code exists. A sign-up that was never
// confirmed has one and an unknown address none, so every answer about the code is one constant
// response, byte for byte. Password lengths are checked before the code, alike for everyone.
const sameAnswerForBadCodes = (response: Response) =>
  response.status === 400 || response.status === 403
    ? Effect.map(peek(response, decodeErrorCode), (error) =>
        Option.exists(error, ({ code }) => codeAnswers.has(code))
          ? new Response(invalidCode, {
              status: 400,
              headers: { "content-type": "application/json" },
            })
          : response,
      )
    : Effect.succeed(response);

const decodeErrorCode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ code: Schema.String })),
);

// A guessed code for an address without an account reaches USER_NOT_FOUND.
const codeAnswers = new Set(["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS", "USER_NOT_FOUND"]);

// In the order Better Auth writes its errors.
const invalidCode = JSON.stringify({ message: "Invalid OTP", code: "INVALID_OTP" });

const codePaths = new Set([
  `${Accounts.path}/email-otp/reset-password`,
  `${Accounts.path}/email-otp/verify-email`,
  `${Accounts.path}${Accounts.confirmAddressPath}`,
]);

export class Service extends Context.Service<
  Service,
  {
    /** Better Auth's handler behind the limits. `route` mounts it. */
    readonly handler: (request: Request) => Effect.Effect<Response, Cause.UnknownError>;
    /** The name Better Auth gives its passkey challenge cookie in this environment. */
    readonly challengeCookie: string;
    readonly origin: string;
    readonly sessions: Ports.SessionResolver["Service"];
    /**
     * A new session of a demo account without its password, as the signed bearer token a sign-in
     * returns. Only `Demo.signIn` calls it. It refuses outside development and preview servers and
     * for any account the seed didn't make, whatever the caller checked.
     */
    readonly signInDemo: (accountId: string) => Effect.Effect<string, NotDemo | Locked>;
    /** Notes the day of the session a sign-in hands out, by its signed token (`InactiveAccounts`). */
    readonly signedIn: (token: string) => Effect.Effect<void>;
    /** Tells the resolver of sessions deleted outside Better Auth, as a new card deletes them. */
    readonly ended: (sessionIds: ReadonlyArray<string>) => Effect.Effect<void>;
  }
>()("@stu/server/auth/Auth/Service") {}

const make = Effect.fnUntraced(function* (password: Hasher | undefined, keys: KeySteps) {
  const { environment } = yield* Deployment.Current;
  const mail = yield* Mail.Service;
  const sql = yield* SqlClient.SqlClient;
  const crypto = yield* Crypto.Crypto;

  const settings = yield* Config.all({
    publicUrl: Config.String("PUBLIC_URL"),
    secret: Config.Redacted("AUTH_SECRET"),
    rpId: Config.String("PASSKEY_RP_ID"),
    nativeApps: NativeApps.config,
    password: Config.succeed(password),
  });

  if (new TextEncoder().encode(Redacted.value(settings.secret)).length < 32) {
    return yield* WeakSecret.make();
  }

  const host = new URL(settings.publicUrl).hostname;

  if (settings.rpId !== host) return yield* ForeignRpId.make({ rpId: settings.rpId, host });

  // Better Auth's callbacks run outside Effect, with this layer's logger and tracer.
  const services = yield* Effect.context();

  const proofs = new WeakMap<Request, Proof>();

  // Admitting an account writes its notebook through the sync engine.
  const writers = yield* Layer.build(SyncServer.writers(Studienbuch.schema));

  type Needs =
    | SqlClient.SqlClient
    | Crypto.Crypto
    | Spaces.Service
    | SyncWriter.Service
    | Mail.Service;

  const provided = <A, E>(effect: Effect.Effect<A, E, Needs>) =>
    effect.pipe(
      Effect.provide(writers),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(Crypto.Crypto, crypto),
      Effect.provideService(Mail.Service, mail),
    );

  const run = <A, E>(effect: Effect.Effect<A, E, Needs>) =>
    effect.pipe(provided, Effect.runPromiseWith(services));

  const deleted = yield* PubSub.unbounded<string>();

  // Resets run after the answer; the layer's scope waits for them or ends them.
  const background = yield* FiberSet.makeRuntime();

  const isDemo = (account: string) =>
    DemoAccounts.isDemo(account).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orDie,
    );

  // Kept in this process like the revocations below.
  const clients = Limits.make(Limits.clientWindow);
  const codes = Limits.make(Limits.clientWindow);
  const mails = Limits.make("1 hour");
  const cooldowns = Limits.make(Duration.seconds(Accounts.resendSeconds));
  const passwords = Limits.make(Limits.clientWindow);
  const signUpTurns = yield* RcMap.make({ lookup: (_address: string) => Semaphore.make(1) });

  // A request within the cooldown mails nothing, so the code already on its way stays the one
  // that works (D90).
  const mayMail = (key: string, now: number) =>
    Option.isNone(cooldowns.take(key, 1, now)) &&
    Option.isNone(mails.take(key, EmailCodes.mailsPerHour, now));

  // Redeeming is free and a sign-up of a known address mails nothing, so a code gives each client
  // three counts back per use in a window: no client mails past the ceiling with it, and none can
  // spend another's.
  const giveBackFor = Effect.fn("Auth.giveBack")(function* (
    client: string,
    request: Request,
    now: number,
  ) {
    const reservation = request.headers.get(Access.reservationHeader);

    if (reservation === null) return;

    const code = yield* provided(AccessCodes.codeOf(reservation));

    if (Option.isNone(code)) return;

    const limit = AccessCodes.signUpBudget * code.value.maxUses;

    if (Option.isNone(codes.take(`${client} ${code.value.id}`, limit, now))) {
      clients.giveBack(client, now);
    }
  });

  // Better Auth answers a refusal itself, so a rejection is the server's failure.
  const answer = (request: Request) => {
    const answered = Effect.tryPromise(() => auth.handler(request));

    return codePaths.has(new URL(request.url).pathname)
      ? Effect.flatMap(answered, sameAnswerForBadCodes)
      : answered;
  };

  // The account a password check is for: the address at sign-in, the session's when changing it.
  const passwordOf = (route: string, request: Request) =>
    route === "/sign-in/email"
      ? addressIn(request)
      : Effect.map(
          Effect.tryPromise(() => auth.api.getSession({ headers: request.headers })),
          (found) =>
            Option.map(Option.fromNullishOr(found), ({ user }) => user.email.toLowerCase()),
        );

  // A password check counts before it runs, so parallel guesses can't all pass the count, and a
  // check that wasn't a wrong password gives its count back.
  const checkingPassword = Effect.fn("Auth.checkingPassword")(function* (
    route: string,
    request: Request,
    now: number,
  ) {
    const address = yield* passwordOf(route, request);

    if (Option.isNone(address)) return yield* answer(request);

    const wait = passwords.take(address.value, wrongPasswords, now);

    if (Option.isSome(wait)) return tooMany(wait.value);

    const response = yield* answer(request);

    if (!(yield* isWrongPassword(response))) passwords.giveBack(address.value, now);

    return response;
  });

  // Better Auth looks the address up before it makes the account, so two sign-ups of one address
  // at once would both find none, and the second would fail on the first's row. So they take
  // turns, and the second finds the account and answers as for any known address. The turn is
  // this process's, like the limits, as a database lock would hold a connection the hooks need.
  const holdingAddress = Effect.fn("Auth.holdingAddress")(function* (request: Request) {
    // Better Auth reads a form too, whose address would take no turn, and no client sends one.
    if (!jsonContentType.test(request.headers.get("content-type") ?? "")) return notJson();

    const email = yield* peek(request, decodeEmailJson);

    if (Option.isNone(email)) return yield* answer(request);

    const turn = yield* RcMap.get(signUpTurns, email.value.email.toLowerCase());

    // A client that hangs up interrupts its request, but Better Auth's work goes on, so the turn
    // lasts until Better Auth answered.
    return yield* turn.withPermits(1)(Effect.uninterruptible(answer(request)));
  }, Effect.scoped);

  // A school's network shares one client address, so a client gets a ceiling per route, and an
  // email address its caps: a few code mails an hour, and a few wrong passwords.
  const limited = Effect.fn("Auth.limited")(function* (request: Request) {
    const route = new URL(request.url).pathname.slice(Accounts.path.length);

    if (!limitedRoutes.has(route)) return yield* answer(request);

    const now = yield* Clock.currentTimeMillis;
    const client = `${route} ${Limits.client(request.headers.get("x-forwarded-for"))}`;
    const ceiling = clients.take(client, Limits.perClient, now);

    if (Option.isSome(ceiling)) return tooMany(ceiling.value);

    const capped = codeRequests.get(route);

    if (capped !== undefined) {
      const address = yield* addressIn(request);

      return Option.isSome(address) && !mayMail(`${route} ${address.value}`, now)
        ? Response.json(capped)
        : yield* answer(request);
    }

    if (passwordRoutes.has(route)) return yield* checkingPassword(route, request, now);

    const response = yield* route === "/sign-up/email" ? holdingAddress(request) : answer(request);

    // Better Auth did the work, so the answer stands even if the count stays spent.
    if (reservedRoutes.has(route) && response.status === 200) {
      yield* giveBackFor(client, request, now).pipe(
        Effect.catchCause((cause) => Effect.logError("A client's count wasn't given back", cause)),
      );
    }

    return response;
  });

  // Every address gets a reset code, also one without an account, so a wrong, spent or expired
  // code answers alike for all and takes as long. Only a confirmed address is mailed its code.
  const startReset = Effect.fn("Auth.startReset")(function* (address: string) {
    const code = yield* freshCode("forget-password", address);
    const user = yield* Effect.promise(() => context.internalAdapter.findUserByEmail(address));

    if (user === null) return;

    // A reset would confirm the address without `beforeEmailVerification`, which admits the
    // account to its school, so an unconfirmed address gets the sign-up's confirmation code. Its
    // sign-up password is the forgotten one, so confirming sets the one typed then.
    if (!user.user.emailVerified) {
      yield* provided(AccessCodes.forgetSignUpPasswords(user.user.id)).pipe(Effect.orDie);

      const confirming = yield* freshCode("email-verification", address);

      yield* holdForCode(address);

      return yield* mail.send(confirmInsteadMail(address, confirming));
    }

    const passkeys = yield* passkeysOf(address);

    yield* mail.send(resetMail(address, code, passkeys, `${settings.publicUrl}/impressum`));
  });

  // Replaces the address's earlier code of this type. The identifier is the email-OTP plugin's.
  // Typed by hand: it reads `auth`, which the callbacks that use it build, a circular inference.
  const freshCode: (
    type: "forget-password" | "email-verification",
    address: string,
  ) => Effect.Effect<string> = Effect.fnUntraced(function* (
    type: "forget-password" | "email-verification",
    address: string,
  ) {
    yield* Effect.promise(() =>
      context.internalAdapter.deleteVerificationByIdentifier(`${type}-otp-${address}`),
    );

    return yield* Effect.promise(() =>
      auth.api.createVerificationOTP({ body: { email: address, type } }),
    );
  });

  // The password a sign-up names, hashed, until its `after` hook keeps it with the reservation.
  const signUps = new WeakMap<Request, string>();

  const signUpPassword = Effect.fn("Auth.signUpPassword")(function* (
    request: Request | undefined,
    password: string,
  ) {
    const hash = yield* Effect.promise(() => context.password.hash(password));

    if (request !== undefined) signUps.set(request, hash);

    return Base64Url.encode(yield* Effect.orDie(crypto.randomBytes(32)));
  });

  // Every confirmation code, a sign-up's own too, holds the address for the cooldown (D90).
  const holdForCode = (address: string) =>
    Effect.map(Clock.currentTimeMillis, (now) =>
      cooldowns.add(`/send-verification-email ${address.toLowerCase()}`, now),
    );

  // Better Auth mails nothing for a known address. One that waits for its code gets a fresh one,
  // which replaces the last as a resend does. The sign-up waits for it, as for a new account's.
  const signedUpAgain = Effect.fn("Auth.signedUpAgain")(function* (address: string) {
    const now = yield* Clock.currentTimeMillis;

    if (!mayMail(`/send-verification-email ${address}`, now)) return;

    yield* mail.send(codeMail(address, yield* freshCode("email-verification", address)));
  });

  const proving = Effect.fn("Auth.proving")(function* (
    request: Request,
    email: string,
    password: string,
  ) {
    // Better Auth lowercases the address before it looks up the code.
    const address = email.toLowerCase();
    const hash = yield* Effect.promise(() => context.password.hash(password));
    const identifier = `email-verification-otp-${address}`;

    proofs.set(request, {
      reservation: Option.fromNullishOr(request.headers.get(Access.reservationHeader)),
      password: Redacted.make(password),
      hash,
      code: yield* EmailCodes.find(context.internalAdapter, identifier),
    });
  });

  const giveCodeBack = (proof: Proof, spent: number) =>
    EmailCodes.giveBack(context.internalAdapter, proof.code, spent);

  // Runs after Better Auth used up the code, so only the code's holder learns that a password is
  // wrong. A wrong one gives the code back with one try less, as a wrong code would. Only the
  // sign-up with the confirming device's own reservation decides, so nobody else's sign-up of the
  // address can lock the student out; without one the typed password counts, as it did.
  const prove = Effect.fn("Auth.prove")(function* (account: string, proof: Proof) {
    const chosen = Option.isNone(proof.reservation)
      ? Option.none<string>()
      : yield* AccessCodes.signUpPassword(account, proof.reservation.value).pipe(Effect.orDie);

    const matches = yield* Option.match(chosen, {
      onNone: () => Effect.succeed(true),
      onSome: (hash) =>
        Effect.promise(() =>
          context.password.verify({ hash, password: Redacted.value(proof.password) }),
        ),
    });

    if (!matches) {
      yield* giveCodeBack(proof, 1);

      return "other password" satisfies Proven;
    }

    // The address, its password and its school in one transaction: a failure leaves the address
    // unconfirmed with a password nobody knows, as before the try. Better Auth's own write of
    // `emailVerified` after it then changes nothing.
    const ended = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          // First, as it takes the account's lock before any of the account's rows.
          yield* AccessCodes.admitConfirmed(account, proof.reservation);

          // Held already, so this only asks whether the account is still there. A sign-up's
          // deletion that came first leaves nothing. One that waits for the lock finds the
          // password just set, which keeps the account (`Expiry`).
          if (!(yield* AccountLock.hold(account, "update"))) return Option.none();

          yield* sql`
            update auth_account set password = ${proof.hash}, "updatedAt" = now()
            where "userId" = ${account} and "providerId" = 'credential'
          `;
          yield* sql`
            update auth_user set "emailVerified" = true, "updatedAt" = now() where id = ${account}
          `;
          yield* sql`delete from auth_passkey where "userId" = ${account}`;
          yield* keys.passkeysDeleted(account);

          const ended = yield* sql<{ readonly id: string; readonly hash: string }>`
            delete from auth_session where "userId" = ${account}
            returning id, encode(sha256(convert_to(token, 'UTF8')), 'hex') as hash
          `;

          yield* keys.removed(
            account,
            ended.map((each) => each.hash),
          );

          return Option.some(ended.map(({ id }) => ({ id })));
        }),
      )
      .pipe(Effect.orDie);

    if (Option.isNone(ended)) return "gone" satisfies Proven;

    // Rows deleted here pass no Better Auth hook, so the resolver hears of them here.
    for (const { id } of ended.value) PubSub.publishUnsafe(deleted, id);

    return "proven" satisfies Proven;
  });

  // The tokens of the sessions a request ended, until its password step keeps their hashes.
  const endedBy = new WeakMap<Request, ReadonlyArray<string>>();

  const passwordChanged = Effect.fn("Auth.passwordChanged")(function* (
    account: string,
    request: Request | undefined,
    session: string | null,
  ) {
    const tokens = request === undefined ? [] : (endedBy.get(request) ?? []);

    const hashes = yield* Effect.forEach(
      tokens,
      (token) => Effect.map(crypto.digest("SHA-256", new TextEncoder().encode(token)), Hex.encode),
      { concurrency: 1 },
    ).pipe(Effect.orDie);

    yield* keys.removed(account, hashes, session);

    const [user] = yield* sql<{ readonly email: string }>`
      select email from auth_user where id = ${account}
    `;

    if (user !== undefined) yield* EmailCodes.drop(user.email);
  });

  const passkeysOf = (email: string) =>
    Effect.map(
      sql<{ readonly createdAt: Date }>`
        select p."createdAt" from auth_passkey p join auth_user u on u.id = p."userId"
        where u.email = ${email} order by p."createdAt"
      `,
      (rows) => rows.map((row) => DateTime.fromDateUnsafe(row.createdAt)),
    ).pipe(Effect.orDie);

  // Typed by hand: it reads `auth`, which the callbacks that use it build, a circular inference.
  const sessionOf: Requests.Session = (headers) => auth.api.getSession({ headers });

  // Reads the session without renewing it, which only the device's own requests may.
  // Typed by hand: `signingOut` below reads it, which would make the type of `auth` circular.
  /** The session of the bearer token in `headers`, while it lives. */
  const liveSession = (
    headers: Headers | undefined,
  ): Promise<{ readonly id: string; readonly userId: string } | null> =>
    headers === undefined
      ? Promise.resolve(null)
      : auth.api
          .getSession({ headers, query: { disableRefresh: true } })
          .then((found) => found?.session ?? null);

  const demoSession: Callbacks["isDemo"] = (headers) =>
    headers === undefined
      ? Promise.resolve(false)
      : auth.api
          .getSession({ headers, query: { disableRefresh: true } })
          .then((found) =>
            found === null ? false : Effect.runPromiseWith(services)(isDemo(found.user.id)),
          );

  const pool = yield* Database.authPool;

  const auth = betterAuth({
    ...options(settings, {
      sendCode: (email, code) =>
        Effect.runPromiseWith(services)(
          Effect.andThen(holdForCode(email), mail.send(codeMail(email, code))).pipe(
            Effect.tapError((error) => Effect.logError("A verification code wasn't sent", error)),
          ),
        ),
      requestReset: (email) => {
        background(
          startReset(email.toLowerCase()).pipe(
            Effect.catchCause((cause) => Effect.logError("A reset didn't start", cause)),
            Effect.provideContext(services),
          ),
        );
      },
      signingUp: (reservation) => run(AccessCodes.claimSignUp(reservation)),
      signedUp: (reservation, email, request) =>
        run(
          Option.match(email, {
            onNone: () => AccessCodes.releaseSignUp(reservation),
            onSome: (address) =>
              AccessCodes.rememberSignUp(
                reservation,
                address,
                Option.fromNullishOr(request === undefined ? undefined : signUps.get(request)),
              ),
          }),
        ),
      signUpPassword: (request, password) => run(signUpPassword(request, password)),
      signedUpAgain: (email, confirmed) =>
        confirmed
          ? Promise.resolve()
          : run(
              signedUpAgain(email.toLowerCase()).pipe(
                Effect.catchCause((cause) => Effect.logError("A fresh code wasn't sent", cause)),
              ),
            ),
      proving: (request, email, password) => run(proving(request, email, password)),
      proven: (account, request) => {
        const proof = request === undefined ? undefined : proofs.get(request);

        if (proof === undefined) {
          // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
          return Promise.reject(APIError.from("BAD_REQUEST", Requests.passwordRequired));
        }

        // Better Auth used up the code, which a failure gives back for the device's retry.
        return run(prove(account, proof).pipe(Effect.tapCause(() => giveCodeBack(proof, 0))));
      },
      sessionDeleted: ({ id, token }, request) => {
        PubSub.publishUnsafe(deleted, id);

        if (request !== undefined) endedBy.set(request, [...(endedBy.get(request) ?? []), token]);
      },
      // Better Auth's own pool and delete, whose hook tells the resolver (`sessionDeleted`).
      sessionCreated: ({ userId, token }, way) =>
        Lockouts.admitsOn(pool, userId, way).then((admitted) =>
          admitted
            ? undefined
            : context.internalAdapter.deleteSession(token).then(() =>
                // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth hooks refuse a request by rejecting with APIError.
                Promise.reject(APIError.from("FORBIDDEN", accountLocked)),
              ),
        ),
      signingOut: (headers, replacedBy) =>
        Promise.all([
          liveSession(headers),
          liveSession(new globalThis.Headers({ authorization: `Bearer ${replacedBy}` })),
        ]).then(([old, next]) =>
          old === null || next === null || old.userId !== next.userId || old.id === next.id
            ? undefined
            : run(
                keys
                  .sessionReplaced(old.userId, { from: old.id, to: next.id })
                  // The sign-out fails with it, so the old session lives on and keeps its links.
                  .pipe(
                    Effect.tapCause((cause) =>
                      Effect.logWarning("A replaced session's links didn't move", cause),
                    ),
                  ),
              ),
        ),
      passwordChanged: (account, request, session) => {
        // Whatever becomes of the rest, the password has changed. No request waits for the mailer.
        background(provided(PasswordNotice.send(account)));

        return run(passwordChanged(account, request, session));
      },
      isDemo: demoSession,
      isDemoAddress: (email) => run(DemoAccounts.isDemoAddress(email).pipe(Effect.orDie)),
      withoutAddress: { run, session: sessionOf },
      accountAddress: AccountAddress.make({
        run,
        session: sessionOf,
        codeMails: {
          take: (address, now) => mayMail(`${Accounts.requestAddressPath} ${address}`, now),
          giveBack: (address, now) => {
            cooldowns.giveBack(`${Accounts.requestAddressPath} ${address}`, now);
            mails.giveBack(`${Accounts.requestAddressPath} ${address}`, now);
          },
        },
        impressum: `${settings.publicUrl}/impressum`,
        openedBy: keys.openedBy,
      }),
      // Better Auth formats its messages itself, and they can quote a request's values, such as a
      // callback URL with an address in it. Only that it logged reaches the logs.
      log: (level) => {
        Effect.runForkWith(services)(
          level === "error"
            ? Effect.logError("Better Auth logged an error")
            : level === "warn"
              ? Effect.logWarning("Better Auth logged a warning")
              : Effect.logDebug("Better Auth logged a message"),
        );
      },
    }),
    database: pool,
  });

  // Typed by hand: the callbacks above read it, which would make its inferred type circular.
  const context: Pick<AuthContext, "internalAdapter" | "secret" | "createAuthCookie"> & {
    readonly password: Hasher;
  } = yield* Effect.promise(() => auth.$context);

  // `disableRefresh` reads a session without renewing it, which only the device's requests may.
  const lookUp = Effect.fn("Auth.resolve")(
    function* (headers: Headers.Headers, query?: { readonly disableRefresh: true }) {
      const found = Option.fromNullishOr(
        yield* Effect.tryPromise(() =>
          auth.api.getSession({ headers: new globalThis.Headers(headers), query }),
        ).pipe(
          Effect.catch(({ cause }) =>
            isGone(cause)
              ? Effect.succeed(null)
              : Effect.die(
                  gaveUp(cause) || noConnection(cause) ? SessionCheckTimedOut.make({}) : cause,
                ),
          ),
        ),
      );

      if (Option.isNone(found)) return Option.none();

      const { session } = found.value;

      // Every request with a session, a sync connection's checks among them, keeps the account.
      yield* InactiveAccounts.seen(session.userId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orDie,
      );

      return Option.some({
        accountId: session.userId,
        sessionId: session.id,
        expiresAt: DateTime.fromDateUnsafe(session.expiresAt),
      });
    },
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.die(SessionCheckTimedOut.make({})),
    }),
  );

  const resolve = (headers: Headers.Headers) => lookUp(headers);

  const signedIn = (token: string) =>
    Effect.asVoid(
      lookUp(Headers.fromInput({ authorization: `Bearer ${token}` }), { disableRefresh: true }),
    );

  const signInDemo = Effect.fn("Auth.signInDemo")(function* (accountId: string) {
    const demo = System.isDevelopmentOrPreview(environment) && (yield* isDemo(accountId));

    if (!demo) return yield* NotDemo.make({ accountId });

    // Better Auth's own path, so its session hooks and expiry apply.
    const session = yield* Effect.tryPromise(() =>
      context.internalAdapter.createSession(accountId),
    ).pipe(
      Effect.catch(({ cause }) =>
        isLockedRefusal(cause) ? Locked.make({ accountId }) : Effect.die(cause),
      ),
    );

    // Signed as the bearer plugin signs a session cookie, which is what a sign-in hands a device.
    const cookie = yield* Effect.promise(() =>
      serializeSignedCookie("", session.token, context.secret),
    );

    return cookie.replace("=", "");
  });

  return {
    handler: limited,
    challengeCookie: context.createAuthCookie(challengeCookie).name,
    origin: new URL(settings.publicUrl).origin,
    sessions: { resolve, revoked: Stream.fromPubSub(deleted) },
    signedIn,
    signInDemo,
    ended: (sessionIds: ReadonlyArray<string>) =>
      Effect.asVoid(PubSub.publishAll(deleted, sessionIds)),
  };
});

/**
 * Better Auth, and the `SessionResolver` the sync server checks tickets and connections with. A
 * session ends for the resolver when Better Auth deletes its row (sign-out, revocation, expiry), its
 * account is deleted (`Deletion.Ended`), or an operator ends it from the console, whose process
 * tells this one through Postgres (`Sessions.listen`). The other revocations stay in this process.
 */
export const layer = (options: { readonly password?: Hasher; readonly keys: KeySteps }) =>
  Layer.effect(Ports.SessionResolver)(
    Effect.gen(function* () {
      const auth = yield* Service;
      const ended = yield* Deletion.Ended;
      const operator = yield* Sessions.listen;

      return {
        resolve: auth.sessions.resolve,
        revoked: Stream.mergeAll([auth.sessions.revoked, Stream.fromPubSub(ended), operator], {
          concurrency: "unbounded",
        }),
      };
    }),
  ).pipe(
    Layer.provideMerge(Layer.effect(Service)(make(options.password, options.keys))),
    Layer.provideMerge(Deletion.ended),
  );

// With `/error` closed, no Better Auth answer is a page. Every answer gets the policy anyway,
// whatever spelling of the path reached Better Auth.
const policy = ContentSecurityPolicy.make({});

/**
 * Better Auth at `Accounts.path`. Devices keep no cookies: a session is a bearer token in the device's
 * secrets, so the virtual devices of one browser can be different accounts and native needs no
 * cookie jar. So the route drops every cookie both ways, except the passkey challenge, which
 * crosses as `Accounts.challengeHeader`.
 */
export const route = HttpRouter.add("*", `${Accounts.path}/*`, (request) =>
  Effect.gen(function* () {
    const auth = yield* Service;

    const challenge = Headers.get(request.headers, Accounts.challengeHeader);

    const headers = Option.match(challenge, {
      onNone: () => Headers.remove(request.headers, "cookie"),
      onSome: (value) => {
        const withCookie = Headers.set(
          request.headers,
          "cookie",
          `${auth.challengeCookie}=${encodeURIComponent(value)}`,
        );

        // Better Auth checks the Origin of every request with a cookie, and native apps send
        // none. A browser can't send this header across sites without a CORS grant, so the request
        // comes from the app itself.
        return Headers.has(withCookie, "origin")
          ? withCookie
          : Headers.set(withCookie, "origin", auth.origin);
      },
    });

    // A new Request, because on Bun `toWeb` hands back the request `Bun.serve` made, whose headers
    // `modify` doesn't change.
    const web = new Request(yield* HttpServerRequest.toWeb(request), { headers });
    const answer = yield* auth.handler(web);
    const token = answer.headers.get("set-auth-token");

    // A sign-in counts before the device's first request. The sign-in stands if that fails.
    if (token !== null) {
      yield* auth
        .signedIn(token)
        .pipe(Effect.catchCause(() => Effect.logWarning("A sign-in's day wasn't noted")));
    }

    const response = HttpServerResponse.fromWeb(answer);

    const withoutCookies = HttpServerResponse.updateCookies(response, () => Cookies.empty);

    return Option.match(Cookies.get(response.cookies, auth.challengeCookie), {
      onNone: () => withoutCookies,
      onSome: (cookie) =>
        HttpServerResponse.setHeader(withoutCookies, Accounts.challengeHeader, cookie.value),
    });
  }).pipe(ContentSecurityPolicy.set(policy)),
);

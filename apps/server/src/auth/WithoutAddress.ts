/**
 * Accounts without an email address (D97): a passkey signs up, or on a device without passkeys the
 * Notfallkarte, which then signs in anywhere. Each sign-up takes a code's use before the account
 * exists, since nobody confirms anything. Its placeholder address takes no mail and no email route.
 */
import { runWithTransaction } from "@better-auth/core/context";
import { createPlaceholderEmail } from "@better-auth/core/utils/email";
import type { PasskeyOptions } from "@better-auth/passkey";
import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import type { Spaces, SyncWriter } from "@stu/sync/server";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { createAdapterFactory } from "better-auth/adapters";
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import type * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AccessCodes } from "../school/AccessCodes.ts";
import { CardLogins } from "./CardLogins.ts";
import { Requests } from "./Requests.ts";

export * as WithoutAddress from "./WithoutAddress.ts";

/** What the effects this plugin runs need: the database, and the sync writers admission uses. */
export type Needs = SqlClient.SqlClient | Crypto.Crypto | Spaces.Service | SyncWriter.Service;

export interface Callbacks {
  /** Runs an effect with the server's services. A failure rejects with the error it failed with. */
  readonly run: <A, E>(effect: Effect.Effect<A, E, Needs>) => Promise<A>;
  readonly session: Requests.Session;
}

// The passkey plugin's own callbacks run outside Effect, where rejecting refuses the request.
const signedOut = () =>
  // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth refuses a request by rejecting with APIError.
  Promise.reject(APIError.from("UNAUTHORIZED", Requests.signedOut));

const unknownCard = { code: Accounts.unknownCard, message: "No account has this card" };

/** The address of an account without one: a random id that isn't the account's, so it says nothing. */
export const placeholder = () =>
  createPlaceholderEmail({
    identifier: generateRandomString(24, "a-z", "0-9"),
    namespace: "konto",
  });

/** Better Auth's account for a new account without an address. Its name lives in the notebook. */
const newUser = () => ({
  email: placeholder(),
  name: "",
  emailVerified: false,
});

/** What the keychain shows for a passkey of an account without an address, unless the app names it. */
const passkeyName = "Studienbuch";

const registrationPaths = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
]);

// A reset request never reaches this plugin: `Auth` answers it in its own hook. For a placeholder
// it makes codes that only these routes would take.
const emailPaths = new Set([
  "/sign-up/email",
  "/sign-in/email",
  "/send-verification-email",
  "/email-otp/verify-email",
  "/email-otp/reset-password",
]);

/** Routes `Auth` limits per client address, as it does every sign-up and sign-in. */
export const limitedRoutes = [Accounts.cardSignUpPath, Accounts.cardSignInPath];

/** Routes whose successful sign-up gives the client's count back, as an email sign-up does. */
export const reservedRoutes = [Accounts.cardSignUpPath];

const LoginBody = Schema.toStandardSchemaV1(Schema.Struct({ login: Accounts.Login }));

const decodeEmail = Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String }));

const decodeCreated = Schema.decodeUnknownResult(
  Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
);

interface Headed {
  readonly headers?: Headers | undefined;
}

const reservationOf = (context: Headed) =>
  Option.fromNullishOr(context.headers?.get(Access.reservationHeader));

/**
 * A registration without a bearer token and with a reservation signs up; one with a token adds a
 * passkey to its session's account. It rests on the headers alone, so every step of one request
 * decides alike.
 */
const signingUp = (context: Headed) =>
  context.headers?.has("authorization") !== true && Option.isSome(reservationOf(context));

/**
 * Better Auth's database in the transaction `run` runs in, so the rows it creates commit or roll
 * back with Studienbuch's own. It only creates: the card sign-up makes its account here, and
 * everything else runs on Better Auth's own pool.
 */
const creatingIn = (
  run: <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) => Promise<A>,
  options: BetterAuthOptions,
) =>
  createAdapterFactory({
    config: { adapterId: "studienbuch-transaction" },
    adapter: () => ({
      create: <T extends Record<string, unknown>>({ model, data }: { model: string; data: T }) =>
        run(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            Effect.flatMap(
              sql<T>`insert into ${sql(model)} ${sql.insert(data)} returning *`,
              ([row]) => Effect.orDie(Effect.fromNullishOr(row)),
            ),
          ),
        ),
      findOne: elsewhere,
      findMany: elsewhere,
      update: elsewhere,
      updateMany: elsewhere,
      delete: elsewhere,
      deleteMany: elsewhere,
      count: elsewhere,
    }),
  })(options);

const elsewhere = () =>
  // oxlint-disable-next-line schnau/no-throwing-errors -- Better Auth's adapter refuses by rejecting.
  Promise.reject(new Error("Only a card sign-up's rows are made in a transaction"));

/**
 * Admits a new passkey account, whose use is spent and whose reservation claims it. A failure
 * leaves the claim to the admissions job (`AccessCodes.layer`), which admits it within a minute.
 */
const admit = (account: string, reservation: string) =>
  AccessCodes.admitSignedUp(account, reservation).pipe(
    Effect.catchCause((cause) =>
      Effect.logError("A passkey sign-up waits for the admissions job", cause),
    ),
    Effect.asVoid,
  );

/**
 * The passkey plugin's registration without a session, for a sign-up that starts with a passkey.
 * The plugin then drops its fresh-session check for everyone, so `plugin`'s hook puts it back for a
 * signed-in request, and lets one without a session through only with a reservation.
 */
export const registration = (run: Callbacks["run"]): PasskeyOptions["registration"] => ({
  requireSession: false,
  // A stand-in: the account comes into being only once the passkey verifies.
  resolveUser: ({ ctx }) =>
    signingUp(ctx)
      ? Promise.resolve({ id: "sign-up", name: ctx.query?.name ?? passkeyName })
      : signedOut(),
  // Runs in the transaction that stores the passkey and makes the session. Better Auth's own, so
  // the admission can't join it: the reservation claims the new account before it commits.
  afterVerification: ({ ctx }) =>
    getSessionFromCtx(ctx).then((session) =>
      session !== null
        ? signingUp(ctx)
          ? signedOut()
          : undefined
        : signingUp(ctx) && ctx.body?.createSession === true
          ? ctx.context.internalAdapter.createUser(newUser(), { method: "passkey" }).then((user) =>
              run(
                AccessCodes.claim(
                  Option.getOrElse(reservationOf(ctx), () => ""),
                  user.id,
                ),
              ).then(() => ({ userId: user.id })),
            )
          : signedOut(),
    ),
});

type Context = Parameters<typeof setSessionCookie>[0];

export const plugin = (callbacks: Callbacks) => {
  const { run } = callbacks;

  /**
   * A new session of the account, handed to the device as every sign-in hands it. Better Auth
   * makes it on its own pool, so it commits while `CardLogins.signingIn` still holds the login.
   */
  const signIn = Effect.fn("WithoutAddress.signIn")(function* (ctx: Context, account: string) {
    const adapter = ctx.context.internalAdapter;
    const user = yield* Effect.promise(() => adapter.findUserById(account));

    if (user === null) return yield* Requests.refused("UNAUTHORIZED", unknownCard);

    const session = yield* Effect.promise(() => adapter.createSession(account));

    yield* Effect.promise(() => setSessionCookie(ctx, { session, user }));

    return { user: { id: account } };
  });

  /** Creates the account, its card login and its first session in the caller's transaction. */
  const create = Effect.fn("WithoutAddress.create")(function* (ctx: Context, accountId: string) {
    const transaction = yield* Effect.context<SqlClient.SqlClient>();
    const adapter = creatingIn(Effect.runPromiseWith(transaction), ctx.context.options);
    const internal = ctx.context.internalAdapter;

    return yield* Effect.promise(() =>
      runWithTransaction(
        adapter,
        () =>
          internal.createUser(newUser(), { method: "recovery-code" }).then((user) =>
            internal
              .createAccount({ userId: user.id, providerId: CardLogins.provider, accountId })
              .then(() => internal.createSession(user.id))
              .then((session) => ({ user, session })),
          ),
        // Better Auth types the callback's promise as the result, which a promise unwraps.
      ).then((created) => created),
    );
  });

  const cardSignUp = createAuthEndpoint(
    Accounts.cardSignUpPath,
    { method: "POST", body: LoginBody, requireHeaders: true },
    (ctx) =>
      run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const { login } = ctx.body;
          const reservation = Option.getOrNull(reservationOf(ctx));

          if (reservation === null)
            return yield* Requests.refused("BAD_REQUEST", Requests.reservationRefused);

          const accountId = yield* CardLogins.digest(login);

          // The use, the account and its school commit together, so a sign-up that fails leaves
          // the use to its retry and no account behind.
          const outcome = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* CardLogins.holdSignUp(accountId);

              // A retry after a lost answer: the card already made its account. Only that
              // sign-up's reservation reaches it, as the app one release back sends a card it
              // found on a shared device with whoever's reservation comes next.
              const known = yield* CardLogins.signingIn(login, (account) =>
                Effect.flatMap(AccessCodes.madeWith(reservation, account), (made) =>
                  made
                    ? signIn(ctx, account)
                    : Requests.refused("BAD_REQUEST", Requests.reservationRefused),
                ),
              );

              if (Option.isSome(known)) return { signedIn: known.value };

              yield* AccessCodes.awaitPublish(reservation);

              if (!(yield* AccessCodes.takeUse(reservation))) {
                return yield* Requests.refused("BAD_REQUEST", Requests.reservationRefused);
              }

              const made = yield* create(ctx, accountId);

              yield* AccessCodes.admitSignedUp(made.user.id, reservation);

              return { made };
            }),
          );

          if ("signedIn" in outcome) return outcome.signedIn;

          yield* Effect.promise(() => setSessionCookie(ctx, outcome.made));

          return { user: { id: outcome.made.user.id } };
        }),
      ),
  );

  const cardSignIn = createAuthEndpoint(
    Accounts.cardSignInPath,
    { method: "POST", body: LoginBody },
    (ctx) =>
      run(
        Effect.flatMap(
          CardLogins.signingIn(ctx.body.login, (account) => signIn(ctx, account)),
          Option.match({
            onNone: () => Requests.refused("UNAUTHORIZED", unknownCard),
            onSome: Effect.succeed,
          }),
        ),
      ),
  );

  // Runs after `Auth`'s own hook, which charged a sign-up's reservation already.
  const refusePlaceholder = createAuthMiddleware((ctx) =>
    run(
      Effect.gen(function* () {
        const reservation = reservationOf(ctx);

        if (ctx.path === "/sign-up/email" && Option.isSome(reservation)) {
          yield* AccessCodes.releaseSignUp(reservation.value);
        }

        return yield* Requests.refused("BAD_REQUEST", Requests.invalidEmail);
      }),
    ),
  );

  const registering = createAuthMiddleware((ctx) =>
    run(
      Effect.gen(function* () {
        const verifying = ctx.path === "/passkey/verify-registration";

        if (signingUp(ctx)) {
          const reservation = Option.getOrElse(reservationOf(ctx), () => "");

          const allowed = verifying
            ? yield* AccessCodes.takeUse(reservation)
            : yield* AccessCodes.usable(reservation);

          if (!allowed) return yield* Requests.refused("BAD_REQUEST", Requests.reservationRefused);

          // The new account's first session, made with the passkey in one transaction.
          return verifying
            ? { context: { body: { ...ctx.body, createSession: true } } }
            : undefined;
        }

        const { account, session, address } = yield* Requests.caller(
          callbacks.session,
          ctx.headers,
        );

        yield* Requests.mayChangeWays(account, session);

        // A new passkey signs nobody in, so a fresh sign-in can't be stretched by registering
        // again. The passkey's name and display name (the passkey patch) are never a placeholder.
        return verifying
          ? { context: { body: { ...ctx.body, createSession: false } } }
          : Accounts.isPlaceholder(address)
            ? { context: { query: { ...ctx.query, name: ctx.query?.name ?? passkeyName } } }
            : undefined;
      }),
    ),
  );

  const registered = createAuthMiddleware((ctx) => {
    const reservation = Option.getOrElse(reservationOf(ctx), () => "");
    const created = decodeCreated(ctx.context.returned);

    return run(
      isAPIError(ctx.context.returned) || Result.isFailure(created)
        ? AccessCodes.returnUse(reservation)
        : admit(created.success.user.id, reservation),
    );
  });

  return {
    id: "studienbuch-without-address",
    endpoints: { cardSignUp, cardSignIn },
    hooks: {
      before: [
        {
          matcher: (context) =>
            emailPaths.has(context.path ?? "") &&
            Option.exists(decodeEmail(context.body), ({ email }) => Accounts.isPlaceholder(email)),
          handler: refusePlaceholder,
        },
        { matcher: (context) => registrationPaths.has(context.path ?? ""), handler: registering },
      ],
      after: [
        {
          matcher: (context) =>
            context.path === "/passkey/verify-registration" && signingUp(context),
          handler: registered,
        },
      ],
    },
  } satisfies BetterAuthPlugin;
};

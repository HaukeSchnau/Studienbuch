/**
 * What `Auth`'s hooks and its plugins share about a request to Better Auth: who makes it, its
 * password field, and the refusals more than one of them answers. A device knows a refusal by its
 * `code`, so each keeps the code Better Auth itself would answer where it has one.
 */
import { Access } from "@stu/api/Access";
import { APIError } from "better-auth/api";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FreshSignIn } from "./FreshSignIn.ts";

export * as Requests from "./Requests.ts";

/** The session a request's headers carry, as every route resolves it, bearer token included. */
export type Session = (headers: Headers) => Promise<{
  readonly session: { readonly id: string; readonly userId: string };
  readonly user: { readonly email: string };
} | null>;

type Status =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "TOO_MANY_REQUESTS"
  | "SERVICE_UNAVAILABLE";

/** Better Auth answers a request that fails with an APIError as that error. */
export const refused = (
  status: Status,
  error: { readonly code: string; readonly message: string },
) => Effect.fail(APIError.from(status, error));

export const reservationRefused = {
  code: Access.reservationRefused,
  message: "A sign-up needs a school's access code",
};

// What Better Auth's own `freshSessionMiddleware` answers, which the app one release back knows.
export const signedOut = { code: "UNAUTHORIZED", message: "Unauthorized" };

const notFresh = { code: "SESSION_NOT_FRESH", message: "Session is not fresh" };

export const invalidEmail = { code: "INVALID_EMAIL", message: "Invalid email" };

export const wrongCode = { code: "INVALID_OTP", message: "Invalid OTP" };

export const demoRefused = {
  code: "DEMO_ACCOUNT",
  message: "Every tester shares this demo account, so it keeps its password and sessions",
};

export const passwordRequired = {
  code: "PASSWORD_REQUIRED",
  message: "Confirming an address sets the account's password",
};

const passwordTooShort = { code: "PASSWORD_TOO_SHORT", message: "Password too short" };

const passwordTooLong = { code: "PASSWORD_TOO_LONG", message: "Password too long" };

/** A request body's field, which Better Auth parses only after the hooks ran. */
export const textOf = Schema.decodeUnknownOption(Schema.String);

/** Why Better Auth would refuse `password`, or none for a password it takes. */
export const lengthProblem = (
  password: Option.Option<string>,
  limits: { readonly minPasswordLength: number; readonly maxPasswordLength: number },
) =>
  Option.match(password, {
    onNone: () => passwordRequired,
    onSome: (value) =>
      value.length < limits.minPasswordLength
        ? passwordTooShort
        : value.length > limits.maxPasswordLength
          ? passwordTooLong
          : undefined,
  });

/** The account that makes the request, its session and its address, or `signedOut`. */
export const caller = Effect.fn("Requests.caller")(function* (
  session: Session,
  headers: Headers | undefined,
) {
  const found = headers === undefined ? null : yield* Effect.promise(() => session(headers));

  if (found === null) return yield* refused("UNAUTHORIZED", signedOut);

  return {
    account: found.session.userId,
    session: found.session.id,
    address: found.user.email,
  };
});

/** Refuses a session that may not add a way in (`FreshSignIn.mayChangeWays`). */
export const mayChangeWays = Effect.fn("Requests.mayChangeWays")(function* (
  account: string,
  session: string,
) {
  if (!(yield* FreshSignIn.mayChangeWays(account, session))) {
    return yield* refused("FORBIDDEN", notFresh);
  }
});

/** Refuses a session whose sign-in is too old to delete the account or change its address. */
export const fresh = Effect.fn("Requests.fresh")(function* (account: string, session: string) {
  if (!(yield* FreshSignIn.isFresh(account, session))) return yield* refused("FORBIDDEN", notFresh);
});

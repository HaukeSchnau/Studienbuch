/**
 * The codes mailed to an address, as Better Auth's email-OTP plugin keeps them: an
 * `auth_verification` row under `<type>-otp-<address>`, or for a change of address under
 * `change-email-otp-<current>-<new>`, whose value ends in the tries the code has had.
 */
import type { AuthContext } from "better-auth";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

export * as EmailCodes from "./EmailCodes.ts";

/** Code mails an address gets per hour from one route, and an account asks for in one. */
export const mailsPerHour = 5;

/** A code's row before a request uses it up. */
export interface Stored {
  readonly identifier: string;
  readonly value: string;
  readonly expiresAt: Date;
}

type Rows = Pick<
  AuthContext["internalAdapter"],
  "findVerificationValue" | "createVerificationValue"
>;

/** The code a request is about to use up, to give back if what follows fails (`giveBack`). */
export const find = (rows: Rows, identifier: string) =>
  Effect.map(
    Effect.promise(() => rows.findVerificationValue(identifier)),
    (row): Option.Option<Stored> =>
      Option.map(Option.fromNullishOr(row), ({ value, expiresAt }) => ({
        identifier,
        value,
        expiresAt,
      })),
  );

/** Puts back a code Better Auth used up, with `spent` more of its tries gone. */
export const giveBack = (rows: Rows, code: Option.Option<Stored>, spent: number) =>
  Option.match(code, {
    onNone: () => Effect.void,
    onSome: ({ identifier, value, expiresAt }) => {
      const at = value.lastIndexOf(":");
      const tries = Number(value.slice(at + 1)) + spent;

      return Effect.promise(() =>
        rows.createVerificationValue({
          identifier,
          value: `${value.slice(0, at)}:${tries}`,
          expiresAt,
        }),
      );
    },
  });

/**
 * Deletes every code for an address its account loses, and the codes that would change it, in the
 * caller's transaction.
 */
export const drop = Effect.fn("EmailCodes.drop")(function* (address: string) {
  const sql = yield* SqlClient.SqlClient;
  const types = ["email-verification", "sign-in", "forget-password"];

  yield* sql`
    delete from auth_verification
    where identifier = any(${types.map((type) => `${type}-otp-${address}`)})
      or starts_with(identifier, ${`change-email-otp-${address}-`})
  `;
});

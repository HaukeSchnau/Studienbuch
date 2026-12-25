import * as Schema from "effect/Schema";

// Accounts over HTTP, which Better Auth answers on the server (ADR 0028). Devices call it with
// their bearer token and keep no cookies.

export * as Accounts from "./Accounts.ts";

/** Where sign-up, sign-in, email codes, passkeys and sessions live, on the server's origin. */
export const path = "/api/auth";

/**
 * Carries the passkey challenge from the options response to the verification request. The
 * server keeps it in a signed cookie for Better Auth, and devices keep no cookies.
 */
export const challengeHeader = "passkey-challenge";

/**
 * What a device sends to `/sign-out` for a session it replaced, as after "Kurz bestätigen": the
 * token of its new one. The server moves what the device added to its keys there (ADR 0043).
 */
export const SignOut = Schema.Struct({
  // As a header can carry it: visible ASCII.
  replacedBy: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[!-~]+$/))),
});

/** The shortest password the server accepts, and the sign-up screen counts toward. */
export const minPasswordLength = 10;

/** How long the mailed code confirms an address. The mail and the app both say so. */
export const codeMinutes = 15;

/**
 * How long an address waits for its next code after one was requested. The server mails nothing
 * sooner, and the app counts down on its button.
 */
export const resendSeconds = 60;

/**
 * An email address as the app and the server check it before Better Auth does: one @, nothing
 * blank, a dot in the domain, and at most the 254 characters of an RFC 5321 path.
 */
export const Address = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u),
);

export const isAddress = Schema.is(Address);

/**
 * Whether an account's address is no address: one under the `.invalid` top-level domain, which no
 * mail reaches (RFC 6761). An account without an address carries one, because Better Auth needs
 * one per account.
 */
export const isPlaceholder = (email: string) => /\.invalid\.?$/iu.test(email);

/**
 * What a Notfallkarte signs in with: 32 bytes derived from the card (`RecoveryCode.login`), as
 * base64url without padding. The server keeps only its SHA-256.
 */
export const Login = Schema.String.check(Schema.isPattern(/^[\w-]{43}$/u));

/**
 * Creates an account without an address with a card's login, in `Login`'s `login` field, and the
 * access code's reservation in `Access.reservationHeader`. The same login again signs in to the
 * account it made, so a retry after a lost answer makes no second account.
 */
export const cardSignUpPath = "/sign-up/recovery-code";

/** Signs in to the account that a card's `login` belongs to, which signed up without an address. */
export const cardSignInPath = "/sign-in/recovery-code";

/** The logins an account signs in with, a list of `{ providerId }`. */
export const loginsPath = "/list-accounts";

/** The `providerId` of an account's password. */
export const passwordLogin = "credential";

/** The `providerId` of a Notfallkarte that signs in. */
export const cardLogin = "recovery-code";

/** The one answer to a login that belongs to no account. */
export const unknownCard = "UNKNOWN_RECOVERY_CODE";

/** The answer to every way in of an account an operator locked, until they unlock it. */
export const locked = "ACCOUNT_LOCKED";

/**
 * Mails a code to `newEmail`, to add it to the caller's account or to replace the address there
 * (ADR 0050). Needs a sign-in as recent as a new passkey does. Its answer says nothing about
 * whether another account has the address.
 */
export const requestAddressPath = "/email-otp/request-email-change";

/**
 * Confirms `newEmail` with its code in `otp`. An account without a password also sends the one it
 * signs in with from then on as `password`. An address the account has already answers the same, so
 * a retry is safe.
 */
export const confirmAddressPath = "/email-otp/change-email";

/**
 * Takes the address in `email` off the caller's account, and its password with it, after a sign-in
 * as recent as a new passkey needs. An account that has another address or none answers the same
 * and keeps what it has, so a retry is safe.
 */
export const removeAddressPath = "/address/remove";

/** The answer to a code for an address that another account has. */
export const addressTaken = "EMAIL_ALREADY_IN_USE";

/** The answer to a request to add the address the account has already. */
export const sameAddress = "EMAIL_IS_THE_SAME";

/** The answer to a removal that would leave the account neither a passkey nor a card that signs in. */
export const lastWayIn = "LAST_WAY_IN";

/**
 * The answer to a removal that would leave a student outside: a Notfallkarte that opens the notebook
 * and signs in nowhere, or nothing that opens the notebook but the devices. A card that does both
 * comes first (`Keys.newCard`).
 */
export const newCardFirst = "NEW_CARD_FIRST";

/** The answer when the old address's notice didn't go out, so the address stayed. */
export const noticeNotSent = "NOTICE_NOT_SENT";

/** The answer to an account's sixth code request for an address within an hour. */
export const tooManyCodes = "TOO_MANY_CODES";

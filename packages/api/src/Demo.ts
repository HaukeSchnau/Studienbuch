import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Busy } from "./Busy.ts";

// The demo school's students, whom development servers and previews let anyone sign in as, and the
// root key the server derives for them (ADR 0027). Every server has the group. Only development and
// preview servers sign anyone in, and every server gives a demo account its own root key.

export * as Demo from "./Demo.ts";

/**
 * The students the seed creates in the demo school: Lena in Jahrgang 11, Tom in 12 and Mia in 13,
 * the Abitur's year.
 */
export const Persona = Schema.Literals(["lena", "tom", "mia"]);

export type Persona = typeof Persona.Type;

/** Each persona's first name, as the app and the notebook's profile show it. */
export const names: Readonly<Record<Persona, string>> = { lena: "Lena", tom: "Tom", mia: "Mia" };

/** The domain of the demo accounts' addresses, a domain of ours. */
export const emailDomain = "demo.studienbuch.app";

/** Each persona's account id. It is fixed, so every seed finds the account again. */
export const accounts: Readonly<Record<Persona, string>> = {
  lena: "demo-lena",
  tom: "demo-tom",
  mia: "demo-mia",
};

/**
 * A password sign-in typed at a demo account's address that the server answered with a persona's
 * account. A device asks for the root key only after one, since it can't take the server's word
 * that an account is a demo account.
 */
export const isDemoSignIn = (email: string, accountId: string) =>
  email.trim().toLowerCase().endsWith(`@${emailDomain}`) &&
  Object.values(accounts).includes(accountId);

const RootKeyBytes = Schema.Uint8Array.check(Schema.isBetweenLength(32, 32));

/**
 * A new session of the persona's account, as the signed bearer token a sign-in returns, and the
 * account's root key of generation 0, which a device keeps as a first device keeps its own.
 */
export class Session extends Schema.Class<Session, { readonly brand: unique symbol }>(
  "Demo.Session",
)({
  account: Schema.String,
  token: Schema.String,
  rootKey: RootKeyBytes,
}) {}

/** The calling demo account's root key of generation 0. */
export class RootKey extends Schema.Class<RootKey, { readonly brand: unique symbol }>(
  "Demo.RootKey",
)({
  rootKey: RootKeyBytes,
}) {}

/** The server is no development or preview server. */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("Demo.Unavailable", {}) {}

/** The server never seeded the demo school, so the persona has no account. */
export class NotSeeded extends Schema.TaggedError<NotSeeded, { readonly brand: unique symbol }>()(
  "Demo.NotSeeded",
  { persona: Persona },
) {}

/** An operator locked the persona's account, so it gets no session until they unlock it. */
export class Locked extends Schema.TaggedError<Locked, { readonly brand: unique symbol }>()(
  "Demo.Locked",
  {},
) {}

/** The request carries no valid session. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "Demo.SignedOut",
  {},
) {}

/** The caller isn't a demo account, so the server holds no key for it. */
export class NotDemo extends Schema.TaggedError<NotDemo, { readonly brand: unique symbol }>()(
  "Demo.NotDemo",
  {},
) {}

export const Rpcs = RpcGroup.make(
  Rpc.make("Demo.signIn", {
    payload: { persona: Persona },
    success: Session,
    error: Schema.Union([Unavailable, NotSeeded, Locked]),
  }),
  /** For the store review account on beta, which signs in with its password. */
  Rpc.make("Demo.rootKey", {
    success: RootKey,
    error: Schema.Union([SignedOut, NotDemo]),
  }).middleware(Busy.Answer),
);

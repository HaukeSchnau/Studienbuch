import { Api } from "@stu/api";
import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { Demo } from "@stu/api/Demo";
import { Ports } from "@stu/sync/client";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";

import { Deadline } from "../api/Deadline.ts";

// Better Auth's routes at `Accounts.path`, the ones Studienbuch uses, with every response parsed,
// and `Demo.signIn`, the one way to a session outside them. A device sends its bearer token and
// keeps no cookies (ADR 0028).

export * as AuthApi from "./AuthApi.ts";

/** Better Auth turned the request down. `code` is its error code, such as `INVALID_OTP`. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "AuthApi.Refused",
  { status: Schema.Int, code: Schema.String },
) {}

/** No answer at all: the device is offline, the server is down, or it didn't answer in time. */
export class Unreachable extends Schema.TaggedError<
  Unreachable,
  { readonly brand: unique symbol }
>()("AuthApi.Unreachable", { cause: Schema.Defect() }) {}

/** The server answered with an error of its own, or with something that isn't Better Auth's. */
export class ServerFailed extends Schema.TaggedError<
  ServerFailed,
  { readonly brand: unique symbol }
>()("AuthApi.ServerFailed", { cause: Schema.Defect() }) {}

type Failure = Refused | Unreachable | ServerFailed;

/** A signed-in device: the account and the bearer token of its new session. */
export interface SignedIn {
  readonly accountId: string;
  readonly token: Redacted.Redacted;
}

/** WebAuthn options as the server sent them, with the challenge that goes back with the answer. */
export interface Ceremony<Options> {
  readonly options: Options;
  readonly challenge: string;
}

/** An authenticator's answer as JSON, which the server checks. It carries no extension results. */
export interface Credential {
  readonly id: string;
  readonly rawId: string;
  readonly type: string;
  readonly authenticatorAttachment?: string | undefined;
  readonly response: Readonly<Record<string, string | number | ReadonlyArray<string> | undefined>>;
  readonly clientExtensionResults: Readonly<Record<string, never>>;
}

const Descriptor = Schema.Struct({
  id: Schema.String,
  type: Schema.Literal("public-key"),
  transports: Schema.String.pipe(Schema.Array, Schema.optional),
});

const Requirement = Schema.Literals(["discouraged", "preferred", "required"]);

/** Options for `navigator.credentials.create`, as JSON. */
export const CreationOptions = Schema.Struct({
  challenge: Schema.String,
  rp: Schema.Struct({ id: Schema.optional(Schema.String), name: Schema.String }),
  user: Schema.Struct({ id: Schema.String, name: Schema.String, displayName: Schema.String }),
  pubKeyCredParams: Schema.Array(
    Schema.Struct({ type: Schema.Literal("public-key"), alg: Schema.Int }),
  ),
  timeout: Schema.optional(Schema.Int),
  excludeCredentials: Descriptor.pipe(Schema.Array, Schema.optional),
  authenticatorSelection: Schema.optional(
    Schema.Struct({
      authenticatorAttachment: Schema.optional(Schema.Literals(["platform", "cross-platform"])),
      residentKey: Schema.optional(Requirement),
      requireResidentKey: Schema.optional(Schema.Boolean),
      userVerification: Schema.optional(Requirement),
    }),
  ),
  hints: Schema.Literals(["security-key", "client-device", "hybrid"]).pipe(
    Schema.Array,
    Schema.optional,
  ),
  attestation: Schema.optional(Schema.Literals(["none", "indirect", "direct", "enterprise"])),
});

export type CreationOptions = typeof CreationOptions.Type;

/** Options for `navigator.credentials.get`, as JSON. */
export const RequestOptions = Schema.Struct({
  challenge: Schema.String,
  rpId: Schema.optional(Schema.String),
  timeout: Schema.optional(Schema.Int),
  allowCredentials: Descriptor.pipe(Schema.Array, Schema.optional),
  userVerification: Schema.optional(Requirement),
});

export type RequestOptions = typeof RequestOptions.Type;

const User = Schema.Struct({ id: Schema.String });

type Body = Readonly<Record<string, string | Credential>>;

type Read<A> = (
  response: HttpClientResponse.HttpClientResponse,
) => Effect.Effect<
  A,
  Schema.SchemaError | HttpClientError.HttpClientError | Cause.NoSuchElementError
>;

// Every sign-in answers with the account in its body and the session's signed token in
// `set-auth-token`. The server accepts only the signed form (ADR 0028).
const userOf = HttpIncomingMessage.schemaBodyJson(Schema.Struct({ user: User }));

const signedIn: Read<SignedIn> = (response) =>
  Effect.all(
    {
      user: Effect.map(userOf(response), (body) => body.user),
      token: Effect.fromOption(Headers.get(response.headers, "set-auth-token")),
    },
    { concurrency: 1 },
  ).pipe(Effect.map(({ user, token }) => ({ accountId: user.id, token: Redacted.make(token) })));

const sessionExpiry = HttpIncomingMessage.schemaBodyJson(
  Schema.NullOr(Schema.Struct({ session: Schema.Struct({ expiresAt: Schema.String }) })),
);

const sessionUser = HttpIncomingMessage.schemaBodyJson(
  Schema.NullOr(Schema.Struct({ user: Schema.Struct({ email: Schema.String }) })),
);

const passkeyList = HttpIncomingMessage.schemaBodyJson(Schema.Array(Schema.Unknown));

const logins = HttpIncomingMessage.schemaBodyJson(
  Schema.Array(Schema.Struct({ providerId: Schema.String })),
);

/** How the session's account can sign in again. A card counts only while its login signs in. */
export interface WaysIn {
  readonly password: boolean;
  readonly passkey: boolean;
  readonly card: boolean;
}

const refusal = HttpIncomingMessage.schemaBodyJson(Schema.Struct({ code: Schema.String }));
const creationOptions = HttpIncomingMessage.schemaBodyJson(CreationOptions);
const requestOptions = HttpIncomingMessage.schemaBodyJson(RequestOptions);

export class Service extends Context.Service<
  Service,
  {
    /** Creates an account. Better Auth mails a code, and answers the same for a known address. */
    /** `reservation` is a code's, from `Access.redeem`, which every sign-up carries. */
    readonly signUp: (
      email: string,
      password: string,
      reservation: Option.Option<string>,
    ) => Effect.Effect<void, Failure>;
    readonly signIn: (email: string, password: string) => Effect.Effect<SignedIn, Failure>;
    readonly sendCode: (email: string) => Effect.Effect<void, Failure>;
    /** Mails a reset code if `email` has an account. The answer is the same either way. */
    readonly requestPasswordReset: (email: string) => Effect.Effect<void, Failure>;
    /** Sets a new password with the mailed code. It signs nobody in. */
    readonly resetPassword: (
      email: string,
      code: string,
      password: string,
    ) => Effect.Effect<void, Failure>;
    /**
     * Confirms the address with its code and sets the account's password, which counts only from
     * here on: anyone can sign up any address. With `reservation`, the server takes only the
     * password the sign-up with it chose, and answers another as a wrong password.
     */
    readonly confirmEmail: (
      email: string,
      code: string,
      password: Redacted.Redacted,
      reservation: Option.Option<string>,
    ) => Effect.Effect<SignedIn, Failure>;
    /** When the session ends now, or `None` once it ended. A call also renews it (D27). */
    readonly session: (token: Redacted.Redacted) => Effect.Effect<Option.Option<Date>, Failure>;
    /** `replacedBy` is the device's new session, where this one makes way for it (`Accounts.SignOut`). */
    readonly signOut: (
      token: Redacted.Redacted,
      replacedBy?: Redacted.Redacted,
    ) => Effect.Effect<void, Failure>;
    /**
     * How the session's account can sign in again. The card of an account that signed up without an
     * address keeps signing in once it adds one (ADR 0050), so an address says nothing about it.
     */
    readonly waysIn: (token: Redacted.Redacted) => Effect.Effect<WaysIn, Failure>;
    /** The account's confirmed address, or `None` for an account without one. */
    readonly address: (token: Redacted.Redacted) => Effect.Effect<Option.Option<string>, Failure>;
    /**
     * Mails a code to `email`, for the session's account to add it or to change its address to it.
     * The answer is the same when another account has the address.
     */
    readonly requestAddress: (
      token: Redacted.Redacted,
      email: string,
    ) => Effect.Effect<void, Failure>;
    /**
     * Confirms `email` with its code. An account without a password sets `password` with it. The
     * same address again answers alike, so a retry after a lost answer is safe.
     */
    readonly confirmAddress: (
      token: Redacted.Redacted,
      email: string,
      code: string,
      password: Option.Option<Redacted.Redacted>,
    ) => Effect.Effect<void, Failure>;
    /** Takes `email` and the password off the account. A retry after a lost answer is safe. */
    readonly removeAddress: (
      token: Redacted.Redacted,
      email: string,
    ) => Effect.Effect<void, Failure>;
    readonly passkeySignInOptions: Effect.Effect<Ceremony<RequestOptions>, Failure>;
    readonly passkeySignIn: (
      challenge: string,
      credential: Credential,
    ) => Effect.Effect<SignedIn, Failure>;
    /**
     * Options for a new passkey of the session's account. `offDevice` asks for one on another
     * device, a phone or a security key, never in this device's own authenticator.
     */
    readonly passkeyCreationOptions: (
      token: Redacted.Redacted,
      offDevice: boolean,
    ) => Effect.Effect<Ceremony<CreationOptions>, Failure>;
    readonly addPasskey: (
      token: Redacted.Redacted,
      challenge: string,
      credential: Credential,
    ) => Effect.Effect<void, Failure>;
    /** Options for the passkey that creates an account without an address with `reservation`. */
    readonly passkeySignUpOptions: (
      reservation: string,
    ) => Effect.Effect<Ceremony<CreationOptions>, Failure>;
    /** Creates the account without an address with its first passkey, and signs in. */
    readonly passkeySignUp: (
      reservation: string,
      challenge: string,
      credential: Credential,
    ) => Effect.Effect<SignedIn, Failure>;
    /**
     * Creates an account without an address whose Notfallkarte has `login`, and signs in. The same
     * login again signs in to the account it made, so a retry after a lost answer is safe.
     */
    readonly cardSignUp: (
      login: Redacted.Redacted,
      reservation: string,
    ) => Effect.Effect<SignedIn, Failure>;
    /** Signs in to the account whose Notfallkarte has `login`, which signed up without an address. */
    readonly cardSignIn: (login: Redacted.Redacted) => Effect.Effect<SignedIn, Failure>;
    /**
     * A new session of a demo persona's account, without a password. Only development and preview
     * servers sign anyone in; the others refuse with `Demo.Unavailable`.
     */
    readonly personaSignIn: (
      persona: Demo.Persona,
    ) => Effect.Effect<SignedIn, Unreachable | Demo.Unavailable | Demo.NotSeeded | Demo.Locked>;
  }
>()("@stu/app/infra/auth/AuthApi/Service") {}

// A 4xx answer carries Better Auth's error code, and so does the 503 that says an address stays
// because its notice didn't go out. Anything else wrong is the server's problem.
const checked = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<HttpClientResponse.HttpClientResponse, Refused | ServerFailed> => {
  const { status } = response;

  if (status < 400) return Effect.succeed(response);

  return refusal(response).pipe(
    Effect.map(({ code }) => code),
    Effect.orElseSucceed(() => (status === 429 ? "RATE_LIMITED" : "UNKNOWN")),
    Effect.flatMap((code) =>
      Effect.fail(
        status >= 500 && code !== Accounts.noticeNotSent
          ? ServerFailed.make({ cause: `HTTP ${status}` })
          : Refused.make({ status, code }),
      ),
    ),
  );
};

const post = (path: string, body: Body) =>
  HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post(path), body);

/** The request with the code's reservation, which admits the account to that code's school. */
const reserved = (
  request: HttpClientRequest.HttpClientRequest,
  reservation: Option.Option<string>,
) =>
  Option.match(reservation, {
    onNone: () => request,
    onSome: (token) => HttpClientRequest.setHeader(request, Access.reservationHeader, token),
  });

/** Better Auth on the device's server, over the device's HTTP client. */
export const layer = Layer.effect(Service)(
  Effect.gen(function* () {
    const server = yield* Ports.Server;

    const client = (yield* HttpClient.HttpClient).pipe(
      HttpClient.mapRequest(
        HttpClientRequest.prependUrl(`${server.origin.origin}${Accounts.path}`),
      ),
    );

    const exchange = <A>(
      request: HttpClientRequest.HttpClientRequest,
      handle: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, Failure>,
    ) =>
      client.execute(request).pipe(
        Effect.mapError((cause) => Unreachable.make({ cause })),
        Effect.flatMap(checked),
        Effect.flatMap(handle),
        Deadline.within(() => Unreachable.make({ cause: "no answer in time" })),
      );

    const send = (request: HttpClientRequest.HttpClientRequest) =>
      exchange(request, () => Effect.void);

    const read = <A>(request: HttpClientRequest.HttpClientRequest, body: Read<A>) =>
      exchange(request, (response) =>
        Effect.mapError(body(response), (cause) => ServerFailed.make({ cause })),
      );

    const waysIn = Effect.fn("AuthApi.waysIn")(function* (token: Redacted.Redacted) {
      const held = yield* read(
        HttpClientRequest.bearerToken(HttpClientRequest.get(Accounts.loginsPath), token),
        logins,
      );

      const passkeys = yield* read(
        HttpClientRequest.bearerToken(HttpClientRequest.get("/passkey/list-user-passkeys"), token),
        passkeyList,
      );

      const signsIn = (login: string) => held.some(({ providerId }) => providerId === login);

      return {
        password: signsIn(Accounts.passwordLogin),
        passkey: passkeys.length > 0,
        card: signsIn(Accounts.cardLogin),
      } satisfies WaysIn;
    });

    const ceremony = <A>(request: HttpClientRequest.HttpClientRequest, body: Read<A>) =>
      exchange(request, (response) =>
        Effect.all(
          {
            options: body(response),
            challenge: Effect.fromOption(Headers.get(response.headers, Accounts.challengeHeader)),
          },
          { concurrency: 1 },
        ).pipe(Effect.mapError((cause) => ServerFailed.make({ cause }))),
      );

    const withChallenge = (request: HttpClientRequest.HttpClientRequest, challenge: string) =>
      HttpClientRequest.setHeader(request, Accounts.challengeHeader, challenge);

    const registration = (challenge: string, credential: Credential) =>
      withChallenge(post("/passkey/verify-registration", { response: credential }), challenge);

    const demo = yield* RpcClient.make(Demo.Rpcs).pipe(
      Effect.provide(
        RpcClient.layerProtocolHttp({ url: `${server.origin.origin}${Api.path}` }).pipe(
          Layer.provide(Api.serialization),
        ),
      ),
    );

    return {
      signUp: (email, password, reservation) =>
        reserved(post("/sign-up/email", { email, password, name: "" }), reservation).pipe(
          send,
          Effect.asVoid,
        ),
      signIn: (email, password) => read(post("/sign-in/email", { email, password }), signedIn),
      sendCode: (email) => post("/send-verification-email", { email }).pipe(send, Effect.asVoid),
      requestPasswordReset: (email) =>
        post("/email-otp/request-password-reset", { email }).pipe(send, Effect.asVoid),
      resetPassword: (email, code, password) =>
        post("/email-otp/reset-password", { email, otp: code, password }).pipe(send, Effect.asVoid),
      confirmEmail: (email, code, password, reservation) =>
        read(
          reserved(
            post("/email-otp/verify-email", {
              email,
              otp: code,
              password: Redacted.value(password),
            }),
            reservation,
          ),
          signedIn,
        ),
      session: (token) =>
        Effect.map(
          read(
            HttpClientRequest.bearerToken(HttpClientRequest.get("/get-session"), token),
            sessionExpiry,
          ),
          (found) =>
            Option.map(Option.fromNullishOr(found), ({ session }) => new Date(session.expiresAt)),
        ),
      signOut: (token, replacedBy) =>
        post(
          "/sign-out",
          replacedBy === undefined ? {} : { replacedBy: Redacted.value(replacedBy) },
        ).pipe(HttpClientRequest.bearerToken(token), send, Effect.asVoid),
      waysIn,
      address: (token) =>
        Effect.flatMap(
          read(
            HttpClientRequest.bearerToken(HttpClientRequest.get("/get-session"), token),
            sessionUser,
          ),
          // The routes behind a session answer an ended one with this refusal; this one with null.
          (found) =>
            found === null
              ? Effect.fail(Refused.make({ status: 401, code: "UNAUTHORIZED" }))
              : Effect.succeed(
                  Accounts.isPlaceholder(found.user.email)
                    ? Option.none()
                    : Option.some(found.user.email),
                ),
        ),
      requestAddress: (token, email) =>
        post(Accounts.requestAddressPath, { newEmail: email }).pipe(
          HttpClientRequest.bearerToken(token),
          send,
        ),
      confirmAddress: (token, email, code, password) =>
        post(Accounts.confirmAddressPath, {
          newEmail: email,
          otp: code,
          ...Option.match(password, {
            onNone: () => undefined,
            onSome: (chosen) => ({ password: Redacted.value(chosen) }),
          }),
        }).pipe(HttpClientRequest.bearerToken(token), send),
      removeAddress: (token, email) =>
        post(Accounts.removeAddressPath, { email }).pipe(
          HttpClientRequest.bearerToken(token),
          send,
        ),
      passkeySignInOptions: ceremony(
        HttpClientRequest.get("/passkey/generate-authenticate-options"),
        requestOptions,
      ),
      passkeySignIn: (challenge, credential) =>
        read(
          withChallenge(
            post("/passkey/verify-authentication", { response: credential }),
            challenge,
          ),
          signedIn,
        ),
      passkeyCreationOptions: (token, offDevice) =>
        ceremony(
          HttpClientRequest.bearerToken(
            HttpClientRequest.get("/passkey/generate-register-options", {
              urlParams: offDevice ? { authenticatorAttachment: "cross-platform" } : {},
            }),
            token,
          ),
          creationOptions,
        ),
      addPasskey: (token, challenge, credential) =>
        registration(challenge, credential).pipe(
          HttpClientRequest.bearerToken(token),
          send,
          Effect.asVoid,
        ),
      passkeySignUpOptions: (reservation) =>
        ceremony(
          reserved(
            HttpClientRequest.get("/passkey/generate-register-options"),
            Option.some(reservation),
          ),
          creationOptions,
        ),
      passkeySignUp: (reservation, challenge, credential) =>
        read(reserved(registration(challenge, credential), Option.some(reservation)), signedIn),
      cardSignUp: (login, reservation) =>
        read(
          reserved(
            post(Accounts.cardSignUpPath, { login: Redacted.value(login) }),
            Option.some(reservation),
          ),
          signedIn,
        ),
      cardSignIn: (login) =>
        read(post(Accounts.cardSignInPath, { login: Redacted.value(login) }), signedIn),
      // The session's root key comes with it, but the device asks for it again (`Demo.rootKey`),
      // as after a password sign-in at a demo address.
      personaSignIn: (persona) =>
        demo["Demo.signIn"]({ persona }).pipe(
          Effect.map(({ account, token }) => ({ accountId: account, token: Redacted.make(token) })),
          Effect.catchTags({ RpcClientError: (cause) => Effect.fail(Unreachable.make({ cause })) }),
          Deadline.within(() => Unreachable.make({ cause: "no answer in time" })),
        ),
    };
  }),
);

import { Access } from "@stu/api/Access";
import { Accounts } from "@stu/api/Accounts";
import { Ports } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import { AuthApi } from "./AuthApi.ts";

// Better Auth's routes the account flows use, in memory and behind the real `AuthApi.layer`, for
// tests where the network loses an answer. It checks no passkey signature, mails one code that
// works once, and has one access code with one use.

export * as AuthServerTesting from "./AuthServerTesting.ts";

export interface Account {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  readonly confirmed: boolean;
  readonly passkeys: ReadonlyArray<string>;
}

/** Where the connection drops: before the server gets the request, or after it did the work. */
export type Loss = "before" | "after";

/** The mailed code, for confirming an address and for a reset. */
export const code = "123456";

const Body = Schema.Struct({
  email: Schema.optional(Schema.String),
  password: Schema.optional(Schema.String),
  otp: Schema.optional(Schema.String),
  response: Schema.optional(Schema.Struct({ id: Schema.String })),
});

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(Body));

const refused = (status: number, refusal: string) => Response.json({ code: refusal }, { status });

const sessionOf = (account: Account) =>
  Response.json(
    { user: { id: account.id } },
    { headers: { "set-auth-token": `token-${account.id}` } },
  );

const ceremony = (options: AuthApi.CreationOptions | AuthApi.RequestOptions) =>
  Response.json(options, { headers: { [Accounts.challengeHeader]: "challenge" } });

const creation: AuthApi.CreationOptions = {
  challenge: "challenge",
  rp: { name: "Studienbuch" },
  user: { id: "sign-up", name: "Studienbuch", displayName: "Studienbuch" },
  pubKeyCredParams: [],
};

const text = new TextDecoder();

/** The server with `accounts`, and `layer`, `AuthApi.layer` on a network that loses what `lose` asks. */
export const make = Effect.fn("AuthServerTesting.make")(function* (
  accounts: ReadonlyArray<Account>,
) {
  const held = yield* Ref.make(accounts);
  const uses = yield* Ref.make(0);
  const mailed = yield* Ref.make(0);
  const codeSpent = yield* Ref.make(false);
  const losses = yield* Ref.make<ReadonlyArray<readonly [path: string, loss: Loss]>>([]);

  const find = Effect.fn("AuthServerTesting.find")(function* (
    match: (account: Account) => boolean,
  ) {
    return Arr.findFirst(yield* Ref.get(held), match);
  });

  const change = (id: string, update: (account: Account) => Account) =>
    Ref.update(
      held,
      Arr.map((account) => (account.id === id ? update(account) : account)),
    );

  /** Spends the mailed code, and answers whether it was right and unspent. */
  const takeCode = (otp: string | undefined) =>
    Ref.modify(codeSpent, (spent) => [otp === code && !spent, spent || otp === code] as const);

  const answer = Effect.fn("AuthServerTesting.answer")(function* (
    route: string,
    body: typeof Body.Type,
  ) {
    switch (route) {
      case "POST /sign-up/email":
      case "POST /sign-out":
        return Response.json({ status: true });

      case "POST /send-verification-email":
        yield* Ref.update(mailed, (count) => count + 1);

        return Response.json({ status: true });

      case "GET /passkey/generate-register-options":
        return (yield* Ref.get(uses)) > 0
          ? refused(400, Access.reservationRefused)
          : ceremony(creation);

      case "POST /passkey/verify-registration": {
        if ((yield* Ref.get(uses)) > 0) return refused(400, Access.reservationRefused);

        const made: Account = {
          id: `account-${(yield* Ref.get(held)).length + 1}`,
          email: "",
          password: "",
          confirmed: true,
          passkeys: body.response === undefined ? [] : [body.response.id],
        };

        yield* Ref.set(uses, 1);
        yield* Ref.update(held, Arr.append(made));

        return sessionOf(made);
      }

      case "GET /passkey/generate-authenticate-options":
        return ceremony({ challenge: "challenge" });

      case "POST /passkey/verify-authentication":
        return Option.match(
          yield* find((account) => account.passkeys.includes(body.response?.id ?? "")),
          { onNone: () => refused(401, "PASSKEY_NOT_FOUND"), onSome: sessionOf },
        );

      case "POST /sign-in/email": {
        const found = yield* find(
          (account) => account.email === body.email && account.password === body.password,
        );

        if (Option.isNone(found)) return refused(401, "INVALID_EMAIL_OR_PASSWORD");

        return found.value.confirmed ? sessionOf(found.value) : refused(403, "EMAIL_NOT_VERIFIED");
      }

      case "POST /email-otp/verify-email": {
        const found = yield* find((account) => account.email === body.email);

        if (Option.isNone(found) || !(yield* takeCode(body.otp))) {
          return refused(400, "INVALID_OTP");
        }

        const confirmed = { ...found.value, confirmed: true, password: body.password ?? "" };

        yield* change(confirmed.id, () => confirmed);

        return sessionOf(confirmed);
      }

      case "POST /email-otp/reset-password": {
        const found = yield* find((account) => account.email === body.email);

        if (Option.isNone(found) || !(yield* takeCode(body.otp))) {
          return refused(400, "INVALID_OTP");
        }

        yield* change(found.value.id, (account) => ({
          ...account,
          password: body.password ?? "",
        }));

        return Response.json({ status: true });
      }

      default:
        return refused(404, "NOT_FOUND");
    }
  });

  const takeLoss = (path: string) =>
    Ref.modify(losses, (all) => {
      const at = all.findIndex(([lost]) => lost === path);

      return at === -1
        ? [Option.none<Loss>(), all]
        : [Option.fromNullishOr(all[at]?.[1]), Arr.remove(all, at)];
    });

  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const path = url.pathname.slice(Accounts.path.length);
      const loss = yield* takeLoss(path);

      const dropped = new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request }),
      });

      if (Option.contains(loss, "before")) return yield* dropped;

      const body = Option.getOrElse(
        decodeBody(request.body._tag === "Uint8Array" ? text.decode(request.body.body) : "{}"),
        () => ({}),
      );

      const response = yield* answer(`${request.method} ${path}`, body);

      if (Option.contains(loss, "after")) return yield* dropped;

      return HttpClientResponse.fromWeb(request, response);
    }),
  );

  return {
    accounts: held,
    uses,
    mailed,
    /** The next request to `path` loses its connection, `before` or `after` the server's work. */
    lose: (path: string, loss: Loss) => Ref.update(losses, Arr.append([path, loss] as const)),
    layer: AuthApi.layer.pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient)(client)),
      Layer.provide(Layer.succeed(Ports.Server)({ origin: new URL("https://one.example") })),
    ),
  };
});

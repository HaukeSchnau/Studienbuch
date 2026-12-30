/**
 * The school a run's students sign up to: a fresh one per run, made with `Dev.createSchool`, which
 * only development and preview servers answer. No run reads or changes the demo school or another
 * run's school, so runs need no reset and may overlap on one preview.
 */
import { Api } from "@stu/api";
import type { Dev } from "@stu/api/Dev";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import { test as base } from "playwright/test";

export * as RunSchool from "./RunSchool.ts";

/**
 * The server under test, such as a preview or a dev instance (`dev-url` prints this worktree's).
 * Beta has no `Dev` RPCs, so a run there can't make its school.
 */
export const origin = Effect.runSync(
  Effect.gen(function* () {
    return (yield* Config.URL("E2E_ORIGIN")).origin;
  }),
);

/** The server's RPC group, as `token`'s account when given. Its scope ends the client. */
const api = (token?: string) =>
  RpcClient.make(Api.Rpcs).pipe(
    Effect.provide(
      RpcClient.layerProtocolHttp({ url: new URL(Api.path, origin).href }).pipe(
        Layer.provide(Api.serialization),
        Layer.provide(
          Layer.effect(HttpClient.HttpClient)(
            Effect.gen(function* () {
              const http = yield* HttpClient.HttpClient;

              return token === undefined
                ? http
                : HttpClient.mapRequest(http, HttpClientRequest.bearerToken(token));
            }),
          ),
        ),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
  );

type Client = Effect.Success<ReturnType<typeof api>>;

/** Runs `use` with the server's RPC group as `token`'s account. */
export const call = <A, E>(token: string, use: (client: Client) => Effect.Effect<A, E>) =>
  Effect.runPromise(api(token).pipe(Effect.flatMap(use), Effect.scoped));

/**
 * Runs `use` as a demo persona, whose session a test can get without a sign-up. The `Dev` RPCs
 * answer only a signed-in account; the persona only asks, and nothing of the demo school changes.
 */
export const asPersona = async <A, E>(use: (client: Client) => Effect.Effect<A, E>) => {
  const { token } = await Effect.runPromise(
    api().pipe(
      Effect.flatMap((client) => client["Demo.signIn"]({ persona: "tom" })),
      Effect.scoped,
    ),
  );

  return call(token, use);
};

/**
 * A new school with an access code for any number of students. With `lessons`, its courses are taught on
 * the weekdays of this school week and the one before, as a Fehlzeit needs.
 */
export const create = ({ lessons = false } = {}) =>
  asPersona((client) => client["Dev.createSchool"]({ lessons }));

/** Playwright's `test` with the run's school, made once per worker. */
export const test = base.extend<object, { readonly school: Dev.School }>({
  school: [
    // oxlint-disable-next-line eslint/no-empty-pattern -- Playwright reads a fixture's dependencies from this pattern, and it must be one.
    async ({}, use) => use(await create()),
    { scope: "worker" },
  ],
});

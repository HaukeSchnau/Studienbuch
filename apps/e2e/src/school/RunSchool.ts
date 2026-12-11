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
 * The server under test, such as a preview or a dev instance (`devenv processes list` names its
 * port). Beta has no `Dev` RPCs, so a run there can't make its school.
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

/**
 * A new school with an access code for any number of students. `Dev.createSchool` answers only a
 * signed-in account, and a demo persona's session is the one a test can get without a sign-up.
 * The persona only asks; nothing of the demo school changes.
 */
const create = Effect.fn("RunSchool.create")(function* () {
  const { token } = yield* Effect.scoped(
    Effect.flatMap(api(), (client) => client["Demo.signIn"]({ persona: "tom" })),
  );

  return yield* Effect.scoped(Effect.flatMap(api(token), (client) => client["Dev.createSchool"]()));
});

/** Playwright's `test` with the run's school, made once per worker. */
export const test = base.extend<object, { readonly school: Dev.School }>({
  school: [
    // oxlint-disable-next-line eslint/no-empty-pattern -- Playwright reads a fixture's dependencies from this pattern, and it must be one.
    async ({}, use) => use(await Effect.runPromise(create())),
    { scope: "worker" },
  ],
});

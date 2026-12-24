import { Api } from "@stu/api";
import { Crash } from "@stu/api/Crash";
import type * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcServer from "effect/rpc/RpcServer";

// Servers for the crash reports' tests, over the app's real protocol and wire format.

export * as CrashServerTesting from "./CrashServerTesting.ts";

export type Server = (request: Request) => Promise<Response>;

/** The address of a script this page has loaded, named `name` as the web export names its own. */
export const loaded = async (name: string) => {
  const url = `${window.location.origin}/${name}-0f3c9a1b2d4e5f60718293a4b5c6d7e8.js`;

  // The browser lists 250 resources, and Vite's modules alone are more.
  performance.clearResourceTimings();
  await (await fetch(url)).text();

  return url;
};

/** `routes` as a server the page can call without a network. */
export const serve = (routes: Layer.Layer<never, never, HttpRouter.HttpRouter>): Server =>
  HttpRouter.toWebHandler(routes, { disableLogger: true }).handler;

/** A server that answers every payload with `answer`. */
export const answering = (
  answer: (payload: Crash.Payload) => Effect.Effect<void, Crash.RateLimited>,
): Server =>
  serve(
    RpcServer.layerHttp({ group: Crash.Rpcs, path: Api.path, protocol: "http" }).pipe(
      Layer.provide([Crash.Rpcs.toLayer({ "Crash.report": answer }), Api.serialization]),
    ),
  );

/** The app's protocol to `server`. `requests` gets how each request goes out, then its body. */
export const connected = (server: Server, requests: Array<string> = []) => {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);

    requests.push(
      JSON.stringify([[...request.headers], request.credentials, request.referrerPolicy]),
      await request.clone().text(),
    );

    return server(request);
  };

  return RpcClient.layerProtocolHttp({ url: `http://studienbuch.test${Api.path}` }).pipe(
    Layer.provide([
      FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch)(fetch))),
      Api.serialization,
    ]),
  );
};

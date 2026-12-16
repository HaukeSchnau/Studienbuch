import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";

/**
 * A server on a free port and a client for it, through the HTTP adapter of the runtime the tests
 * run on. The release serves with Bun's adapter, which hands a route the request `Bun.serve` made,
 * where Node's builds one of its own. So `test-server-bun` runs the route tests on Bun too.
 */
export const layer: typeof NodeHttpServer.layerTest =
  "Bun" in globalThis ? BunHttpServer.layerTest : NodeHttpServer.layerTest;

export * as HttpServerTesting from "./HttpServerTesting.ts";

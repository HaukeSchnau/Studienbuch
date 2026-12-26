import * as Effect from "effect/Effect";

import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { WaysIn } from "./WaysIn.ts";
import { WaysInServer } from "./WaysInServer.ts";

export * as AddressRemoval from "./AddressRemoval.ts";

/**
 * What stays without the account's address, as the server says now (`WaysIn.withoutAddress`). Where a
 * card has to come first and the server takes none before a due renewal, this device renews the key,
 * or this fails with what the student does first (`NotebookKeys.renewFirst`).
 */
export const left = Effect.gen(function* () {
  const server = yield* WaysInServer.Service;
  const ask = Effect.map(server.list, WaysIn.withoutAddress);
  const now = yield* ask;

  if (now !== "later") return now;

  yield* NotebookKeys.renewFirst;
  const then = yield* ask;

  return then === "later" ? yield* NotebookKeys.Problem.make({ reason: "renewal-due" }) : then;
});

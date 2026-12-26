import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, layer } from "@effect/vitest";
import { DatabaseTesting } from "@stu/server/src/infra/database/DatabaseTesting.ts";
import { KeyStoreTesting } from "@stu/server/src/keys/KeyStoreTesting.ts";
import { Postgres18 } from "@stu/sync/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CardStepsTesting } from "./CardStepsTesting.ts";

const server = Layer.mergeAll(KeyStoreTesting.receipts, CardStepsTesting.crypto).pipe(
  Layer.provideMerge(DatabaseTesting.prepared),
  Layer.provideMerge(NodeServices.layer),
);

// What a device does with a card depends on the lock, the connection, the sign-in and what other
// devices did meanwhile, and each repair of one order broke another. These starts and depths are the
// shortest that found each of those faults. One step more takes minutes.
describe.skipIf((Postgres18.socket ?? null) === null)("Every order of steps with a card", () => {
  layer(server, { excludeTestServices: true })((it) => {
    it.effect.each([
      { account: "ada", address: true, phone: "locked", counts: true, depth: 2 },
      { account: "ben", address: false, phone: "locked", counts: true, depth: 2 },
      { account: "cleo", address: false, phone: "open", counts: false, depth: 3 },
    ] as const)(
      "keeps the rules: address $address, phone $phone, a card counts $counts, $depth steps",
      ({ account, depth, ...start }) =>
        Effect.gen(function* () {
          const { broken } = yield* CardStepsTesting.walk(account, start, depth);

          expect(broken).toEqual([]);
        }),
    );
  });
});

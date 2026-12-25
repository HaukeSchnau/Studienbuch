import { Keys } from "@stu/api/Keys";
import type { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";

import { Deadline } from "../api/Deadline.ts";

// The renewals of the account's root key the server took (`Keys.Kept`), as the engine keeps them:
// JSON by generation, which it stores and hands back without reading it.

export * as KeptRenewals from "./KeptRenewals.ts";

type Operation = Parameters<SyncClient.Interface["keep"]>[0][number];

const json = Schema.toCodecJson(Keys.Kept);
const encode = Schema.encodeEffect(json);
const decode = Schema.decodeUnknownEffect(json);

/** `kept` as `SyncClient.keep` takes it. */
export const toOperation = (kept: Keys.Kept) =>
  Effect.map(Effect.orDie(encode(kept)), (operation): Operation => ({
    generation: kept.rotation.record.generation,
    operation,
  }));

/** A renewal `SyncClient.toResend` answered. Only `toOperation` writes one, so it parses. */
export const fromOperation = ({ operation }: Operation) => Effect.orDie(decode(operation));

/**
 * The device's own seal with the renewals the server keeps, for the engine (`SyncClient.Options`),
 * or none while the server doesn't answer: the engine asks again on its next round.
 */
export const ownSeal = Effect.map(RpcClient.make(Keys.Rpcs), (keys) =>
  keys["Keys.ownSeal"]().pipe(
    Deadline.within(() => "late" as const),
    Effect.map(Option.fromNullishOr),
    Effect.orElseSucceed(() => Option.none<Keys.OwnSeal>()),
    Effect.map(
      Option.map(({ seal, records, kept }) =>
        Effect.map(Effect.forEach(kept, toOperation, { concurrency: 1 }), (operations) => ({
          seal,
          records,
          kept: operations,
        })),
      ),
    ),
    Effect.flatMap(Effect.transposeOption),
  ),
);

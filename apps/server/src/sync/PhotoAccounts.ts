/**
 * Who may put photos on homework: the accounts `PHOTO_ACCOUNTS` names, until photos are ready for
 * everybody. Another account's upload gets the final answer of a full quota, never one its device
 * tries again, because its other changes would wait behind that. Downloads ask nothing here.
 */
import { Photos } from "@stu/api/Photos";
import { Blobs, Ports } from "@stu/sync/server";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

export * as PhotoAccounts from "./PhotoAccounts.ts";

/** `*` for everybody, or account ids separated by commas. Empty names nobody, as a missing one. */
const List = Schema.String.check(Schema.isPattern(/^(?:\*|[\w-]+(?:,[\w-]+)*)?$/u));

/** Redacted, so that a malformed list stops the server without its ids in the log. */
const list = Config.schema(Schema.Redacted(List), "PHOTO_ACCOUNTS").pipe(
  Config.withDefault(Redacted.make("")),
  // The log shows an error without its message (`Telemetry.textless`), so this names the variable.
  Effect.tapError(() =>
    Effect.logError(
      "PHOTO_ACCOUNTS can't be read. It holds * or account ids, separated by commas alone",
    ),
  ),
);

export const layer = Layer.effect(
  Ports.BlobQuota,
  Effect.map(list, (redacted) => {
    const value = Redacted.value(redacted);
    const ids = new Set(value === "" ? [] : value.split(","));

    return Ports.BlobQuota.of({
      bytesOf: (account) => (value === "*" || ids.has(account) ? Blobs.quotaBytes : 0),
    });
  }),
);

export const handlers = Photos.Rpcs.toLayer(
  Effect.gen(function* () {
    const sessions = yield* Ports.SessionResolver;
    const store = yield* Ports.BlobStore;
    const quota = yield* Ports.BlobQuota;

    return Photos.Rpcs.of({
      "Photos.mine": Effect.fn("PhotoAccounts.mine")(function* (_, { headers }) {
        const session = yield* sessions.resolve(headers);

        if (Option.isNone(session)) return yield* Photos.SignedOut.make();

        return { open: Option.isSome(store) && quota.bytesOf(session.value.accountId) > 0 };
      }),
    });
  }),
);

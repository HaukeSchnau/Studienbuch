import { Photos as Api } from "@stu/api/Photos";
import { Ports, SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { ApiProtocol } from "../../infra/api/ApiProtocol.ts";
import { ServerCall } from "../../infra/api/ServerCall.ts";
import { Photos } from "../../infra/photos/Photos.ts";
import { layer as platform } from "../../infra/photos/platform.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";

// Whether the student may put new photos on a homework: the server names the accounts, and the
// platform has to have a way to take one. Photos that exist show either way.

export * as PhotosOffered from "./PhotosOffered.ts";

const protocol = Layer.unwrap(
  Effect.map(Ports.Session, (session) => ApiProtocol.authenticated(session.token)),
);

const runtime = Atom.family((accountId: string) =>
  Atom.runtime(
    Layer.mergeAll(protocol, platform, KeyValueStore.layerSql()).pipe(
      Layer.provideMerge(AccountEngine.app(accountId)),
    ),
  ),
);

const key = "photos-offered";

/** The server's answer. None from an older server, a busy one, or without a connection. */
const asked = RpcClient.make(Api.Rpcs).pipe(
  Effect.flatMap((client) =>
    client["Photos.mine"]().pipe(ServerCall.patiently(() => "unanswered" as const)),
  ),
  Effect.map(({ open }) => open),
  Effect.option,
  Effect.scoped,
);

/**
 * The last answer, which the device keeps for when it is offline, and a new one each time the engine
 * reaches the server. The root layout mounts it, so it is there before a sheet opens.
 */
const answer = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(
      Effect.gen(function* () {
        const { sources } = yield* Photos.Service;

        const store = KeyValueStore.toSchemaStore(
          yield* KeyValueStore.KeyValueStore,
          Schema.Boolean,
        );

        const sync = yield* SyncClient.Service;

        if (sources.length === 0) return Stream.make(false);
        const kept = yield* Effect.orElseSucceed(store.get(key), () => Option.none<boolean>());

        const answers = sync.status.changes.pipe(
          Stream.map((status) => status.connection === "online"),
          Stream.changes,
          Stream.filter((online) => online),
          Stream.mapEffect(() => asked),
          Stream.flatMap((open) => (Option.isSome(open) ? Stream.make(open.value) : Stream.empty)),
          Stream.tap((open) => Effect.ignore(store.set(key, open))),
        );

        return answers.pipe(Stream.prepend([Option.getOrElse(kept, () => false)]));
      }),
    ),
  ),
);

/** Whether the sheet and the homework's page offer to add a photo. */
export const offered = Atom.family((accountId: string) =>
  Atom.make((get) => AsyncResult.getOrElse(get(answer(accountId)), () => false)),
);

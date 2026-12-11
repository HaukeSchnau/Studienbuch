import type { Devices as Api } from "@stu/api/Devices";
import { DeviceName, Notebook } from "@stu/core";
import { DeviceDatabase, DeviceSchema, Ports, SyncClient, SyncQuery } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { ApiProtocol } from "../../infra/api/ApiProtocol.ts";
import { thisDeviceName } from "../../infra/device/this-device.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Schema as Tables } from "../../infra/sqlite/Schema.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Devices } from "./Devices.ts";
import { DeviceServer } from "./DeviceServer.ts";

// "Geräte" as atoms for its screen, on the account's engine, and the step that names this device
// in the notebook so the student's other devices can tell it apart.

export * as DevicesState from "./DevicesState.ts";

/** `DeviceServer` over HTTP, with the token of the engine's session at each call. */
const deviceServer = DeviceServer.layer.pipe(
  Layer.provide(
    Layer.unwrap(Effect.map(Ports.Session, (session) => ApiProtocol.authenticated(session.token))),
  ),
);

const runtime = Atom.family((accountId: string) =>
  Atom.runtime(deviceServer.pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  name: DeviceSchema.decodeView(DeviceName.Row),
};

/** The names the devices wrote, by session, and the notebook this device writes its own into. */
interface Stored {
  readonly names: ReadonlyMap<string, string>;
  readonly notebook: Option.Option<Notebook.Id>;
}

const read = Effect.gen(function* () {
  const db = yield* DeviceDatabase.make;
  const names = yield* Effect.flatMap(db.select().from(Tables.DeviceName), decode.name);
  const notebooks = yield* Effect.flatMap(db.select().from(Tables.Notebook), decode.notebook);

  // An account at two schools has two notebooks; every device names itself in the same one.
  const [first] = notebooks.map((row) => row.id).sort();

  return {
    names: new Map(names.map((row) => [row.id, row.name])),
    notebook: Option.map(Option.fromNullishOr(first), (id) => Notebook.Id.make(id)),
  } satisfies Stored;
}).pipe(Effect.catchTags({ SchemaError: Effect.die }));

/** `Stored`, again whenever a name or a notebook arrives, as after a first sign-in's pull. */
const stored = Atom.family((accountId: string) =>
  SyncQuery.family(
    runtime(accountId),
    SyncQuery.read({ tables: [Notebook.Row, DeviceName.Row], run: () => read }),
  )(),
);

/**
 * Writes this device's name under its session (`Devices.naming`) when it holds the notebook's key:
 * a locked device would only queue a change it can't send, which "Abmelden" then warns about.
 */
const nameHere = Effect.fn("DevicesState.nameHere")(function* (
  devices: ReadonlyArray<Api.Device>,
  { names, notebook }: Stored,
) {
  const write = Devices.naming(devices, names, notebook, thisDeviceName());

  if (Option.isSome(write)) yield* (yield* SyncClient.Service).mutate(DeviceName.set, write.value);
});

/** Whether the device holds the notebook's key, false while that loads. */
const holdsKey = (status: Parameters<typeof NotebookKeys.unlocked>[0]) =>
  Option.getOrElse(NotebookKeys.unlocked(status), () => false);

/** What `nameHere` needs, once the device holds the key and the notebook is here. */
const ready = (get: Atom.FnContext, accountId: string) =>
  Option.filter(
    AsyncResult.value(get(stored(accountId))),
    ({ notebook }) => holdsKey(get(KeysState.status(accountId))) && Option.isSome(notebook),
  );

/**
 * The account's devices for "Geräte", this one first, named. Reading it asks the server, again
 * when a name arrives, and names this device in the notebook when its name isn't there yet.
 */
export const devices = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) => {
    const local = ready(get, accountId);

    const names = Option.match(AsyncResult.value(get(stored(accountId))), {
      onNone: () => new Map<string, string>(),
      onSome: (found) => found.names,
    });

    return Effect.gen(function* () {
      const listed = yield* (yield* DeviceServer.Service).list;

      if (Option.isSome(local)) yield* nameHere(listed, local.value);

      return Devices.shown(listed, names, thisDeviceName(), yield* DateTime.now);
    });
  }),
);

/** Whether this device's notebook is locked, so removing another may leave the student without a way in. */
export const locked = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.contains(NotebookKeys.unlocked(get(KeysState.status(accountId))), false),
  ),
);

/** "Gerät entfernen" for the device of session `id`; the list reads the server again after it. */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((id, get) =>
    Effect.ensuring(
      Effect.flatMap(DeviceServer.Service, (server) => server.remove(id)),
      Effect.sync(() => get.registry.refresh(devices(accountId))),
    ),
  ),
);

const isUnreachable = Schema.is(DeviceServer.Unreachable);

/** The server can't be reached: ask again, at most every five minutes. */
const askAgain = Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("5 minutes")]);

/**
 * Names this device in the notebook at each start, once it holds the key and the notebook arrived,
 * so a device the student loses later already has its name on the others. The tabs mount it.
 */
export const naming = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Option.match(ready(get, accountId), {
      onNone: () => Effect.void,
      onSome: (local) =>
        Effect.flatMap(DeviceServer.Service, (server) => server.list).pipe(
          Effect.retry({ schedule: askAgain, while: isUnreachable }),
          Effect.flatMap((listed) => nameHere(listed, local)),
          Effect.catchCause((cause) => Effect.logWarning("This device didn't name itself", cause)),
        ),
    }),
  ),
);

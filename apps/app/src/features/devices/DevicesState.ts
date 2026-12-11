import { DeviceName, Notebook } from "@stu/core";
import { DeviceDatabase, DeviceSchema, Ports, SyncClient, SyncQuery } from "@stu/sync/client";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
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
import { AccountState } from "../account/AccountState.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Devices } from "./Devices.ts";
import { DeviceServer } from "./DeviceServer.ts";

// "Geräte" as atoms for its screen, on the account's engine, and the step that names this device
// in the notebook so the student's other devices can tell it apart. Only that step writes the name.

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

/** The names the devices wrote, by row id (`DeviceName.idOf`), and the notebook for this one's. */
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

/** Whether the device holds the notebook's key, false while that loads. */
const holdsKey = (status: Parameters<typeof NotebookKeys.unlocked>[0]) =>
  Option.getOrElse(NotebookKeys.unlocked(status), () => false);

/** The account's sessions as the server lists them, and when it answered. */
export const listed = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Effect.all(
      { devices: Effect.flatMap(DeviceServer.Service, (server) => server.list), at: DateTime.now },
      { concurrency: 1 },
    ),
  ),
);

/** The account's devices for "Geräte", this one first, named by what each wrote (`listed`). */
export const devices = Atom.family((accountId: string) =>
  Atom.make((get) => {
    const names = Option.match(AsyncResult.value(get(stored(accountId))), {
      onNone: () => new Map<string, string>(),
      onSome: (found) => found.names,
    });

    return AsyncResult.map(get(listed(accountId)), ({ devices, at }) =>
      Devices.shown(devices, names, thisDeviceName(), at),
    );
  }),
);

/** Whether this device's notebook is locked, so removing another may leave the student without a way in. */
export const locked = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.contains(NotebookKeys.unlocked(get(KeysState.status(accountId))), false),
  ),
);

/**
 * "Gerät entfernen" for the device of session `id`; the list reads the server again after it, and
 * the device renews the account's root key (`KeysState.reconciled`).
 */
export const remove = Atom.family((accountId: string) =>
  runtime(accountId).fn<string>()((id, get) =>
    // Also after a failure: the removal may have happened with its answer lost.
    Effect.ensuring(
      Effect.flatMap(DeviceServer.Service, (server) => server.remove(id)),
      Effect.sync(() => {
        get.registry.refresh(listed(accountId));
        get.registry.refresh(KeysState.reconciled(accountId));
      }),
    ),
  ),
);

const isUnreachable = Schema.is(DeviceServer.Unreachable);

/** The server can't be reached: ask again, at most every five minutes. */
const askAgain = Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("5 minutes")]);

/** Whether the account holds a session on this device, by its token, so a new session is a change. */
const token = Atom.family((accountId: string) =>
  Atom.make((get) =>
    AsyncResult.value(get(AccountState.current)).pipe(
      Option.flatten,
      Option.filter((signed) => signed.accountId === accountId),
      Option.flatMap((signed) => signed.token),
    ),
  ).pipe(Atom.withEquality(Equal.equals)),
);

/** This device's session id (`Devices.Device.current`), asked once per session. */
const session = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Option.isNone(get(token(accountId)))
      ? Effect.succeedNone
      : Effect.flatMap(DeviceServer.Service, (server) => server.list).pipe(
          Effect.retry({ schedule: askAgain, while: isUnreachable }),
          Effect.map((devices) =>
            Option.map(
              Option.fromNullishOr(devices.find((device) => device.current)),
              (device) => device.id,
            ),
          ),
        ),
  ),
);

/**
 * Names this device in the notebook under its session (`Devices.naming`), at each start and after
 * each new session, once it holds the notebook's key, so a device the student loses later already
 * has its name on the others. A locked device would queue a change it can't send. The tabs mount it.
 */
export const naming = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) => {
    const write = Option.flatMap(AsyncResult.value(get(stored(accountId))), ({ names, notebook }) =>
      holdsKey(get(KeysState.status(accountId)))
        ? Devices.naming(
            Option.flatten(AsyncResult.value(get(session(accountId)))),
            names,
            notebook,
            thisDeviceName(),
          )
        : Option.none(),
    );

    return Option.match(write, {
      onNone: () => Effect.void,
      onSome: (args) =>
        Effect.flatMap(SyncClient.Service, (sync) => sync.mutate(DeviceName.set, args)).pipe(
          Effect.catchCause((cause) => Effect.logWarning("This device didn't name itself", cause)),
        ),
    });
  }),
);

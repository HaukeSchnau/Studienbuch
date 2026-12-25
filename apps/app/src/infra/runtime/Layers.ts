import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";

import { ApiProtocol } from "../api/ApiProtocol.ts";
import { ServerOrigin } from "../api/ServerOrigin.ts";
import { Device } from "../device/Device.ts";
import { clearPrintCopies, clearUrlCache } from "../device/files.ts";
import { VirtualDevice } from "../device/VirtualDevice.ts";
import { DeviceSessions } from "../keychain/DeviceSessions.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { MemoryKeychain } from "../keychain/MemoryKeychain.ts";
import { layer as platformKeychain } from "../keychain/platform.ts";
import { AppLifecycle } from "../lifecycle/AppLifecycle.ts";
import { AccountDatabase } from "../sqlite/AccountDatabase.ts";
import { removeLeftovers } from "../sqlite/database.ts";
import { Forgetting } from "./Forgetting.ts";

// What the app runs on, one set per device: this phone or browser tab, or each virtual device of
// the Sync Lab in one tab. Packages add their layer with one line in `device` or `account`.

export * as Layers from "./Layers.ts";

// Copies outside the account's database: what an older server let the URL cache keep, and the PDFs a
// print sheet left when the app ended with it open.
const clearCopies = Effect.andThen(clearUrlCache, clearPrintCopies);

// A sign-out deletes the account's database and those copies.
const remove = (accountId: string) =>
  Effect.andThen(AccountDatabase.remove(accountId), clearCopies);

// Before anyone signs in: finish the sign-outs an earlier run left, drop a sign-up's card an older
// build staged, delete what M0 builds kept, and the copies a print sheet or the URL cache left.
// Every screen shares the device's one build, so a step that fails leaves its work to a later start
// instead of failing it.
const start = Effect.all(
  [Forgetting.resume(remove), DeviceSessions.tidy, removeLeftovers, clearCopies],
  { concurrency: 1 },
);

/**
 * Everything a device has before anyone signs in: the server, the sessions of the accounts signed
 * in here, the app's lifecycle, and HTTP and WebSocket for the engine's connection.
 */
export const device = (options: Device.Options) =>
  Layer.mergeAll(
    AppLifecycle.layer,
    ApiProtocol.httpClient,
    Socket.layerWebSocketConstructorGlobal,
    Layer.effectDiscard(start),
  ).pipe(
    Layer.provideMerge(DeviceSessions.layer),
    Layer.provideMerge(ServerOrigin.layer),
    Layer.provideMerge(platformKeychain),
    Layer.provideMerge(Device.layer(options)),
  );

/**
 * This app's own device. Every atom runtime that names this one value shares one build of it, so
 * the device's sessions and secrets have a single writer.
 */
export const app = device({ name: VirtualDevice.current });

/**
 * What a signed-in account adds on top of its device's layers: its secrets, its key pin and its
 * database. On a public computer they live in memory of their own, so closing the layer forgets
 * them.
 */
export const account = (accountId: string, publicComputer: boolean) => {
  const stores = Layer.mergeAll(
    Keychain.accountSecrets(accountId),
    Keychain.accountKeyPin(accountId),
    AccountDatabase.layer(accountId, publicComputer),
    Layer.succeed(Device.PublicComputer)(publicComputer),
  );

  return publicComputer ? Layer.provide(stores, MemoryKeychain.layer()) : stores;
};

/**
 * Deletes what an account left on this device at sign-out: its database, its secrets and its
 * session, and only its own, and empties the URL cache, then runs `signedOut`
 * (`Forgetting.forget`). Close its `account` layer first.
 */
export const forget = <E, R>(accountId: string, signedOut: Effect.Effect<void, E, R>) =>
  Forgetting.forget(accountId, remove, signedOut);

/** The rest of a sign-out that `AccountEngine.Engines.forget` began (`Forgetting.end`). */
export const endSignOut = <E, R>(accountId: string, signedOut: Effect.Effect<void, E, R>) =>
  Forgetting.end(accountId, remove, signedOut);

/** Finishes the sign-outs this device began and didn't finish (`Forgetting.finish`). */
export const finishSignOuts = Forgetting.finish(remove);

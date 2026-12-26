import * as RpcSerialization from "effect/rpc/RpcSerialization";
import { Access } from "./Access.ts";
import { AccountDeletion } from "./AccountDeletion.ts";
import { Crash } from "./Crash.ts";
import { Demo } from "./Demo.ts";
import { Devices } from "./Devices.ts";
import { Dev } from "./Dev.ts";
import { Keys } from "./Keys.ts";
import { Mail } from "./Mail.ts";
import { Photos } from "./Photos.ts";
import { System } from "./System.ts";
import { WaysIn } from "./WaysIn.ts";

/** Clients post RPC requests here, on the server's own origin (or `EXPO_PUBLIC_API_URL` on native). */
export const path = "/api/rpc";

/** Every RPC group the server serves at `path`. */
export const Rpcs = System.Rpcs.merge(
  Mail.Rpcs,
  Dev.Rpcs,
  Demo.Rpcs,
  Keys.Rpcs,
  Access.Rpcs,
  AccountDeletion.Rpcs,
  Devices.Rpcs,
  WaysIn.Rpcs,
  Crash.Rpcs,
  Photos.Rpcs,
);

/** The wire format of `path`. Client and server provide this same layer. */
export const serialization = RpcSerialization.layerNdjson;

export * as Api from "./Api.ts";

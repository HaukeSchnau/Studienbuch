import { Api } from "@stu/api";
import { Mail as ApiMail } from "@stu/api/Mail";
import { System } from "@stu/api/System";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcServer from "effect/rpc/RpcServer";
import { Deletion } from "../account/Deletion.ts";
import { SignedInDevices } from "../account/SignedInDevices.ts";
import { WaysIn } from "../account/WaysIn.ts";
import { CrashReports } from "../crashes/CrashReports.ts";
import { PersonaSignIn } from "../demo/PersonaSignIn.ts";
import { Shortcuts } from "../dev/Shortcuts.ts";
import { Worktree } from "../dev/Worktree.ts";
import { S3Bucket } from "../infra/blobs/S3Bucket.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { KeyCalls } from "../keys/KeyCalls.ts";
import { Redemption } from "../school/Redemption.ts";
import { Busy } from "./Busy.ts";
import { PhotoAccounts } from "../sync/PhotoAccounts.ts";

const handlers = System.Rpcs.merge(ApiMail.Rpcs).toLayer(
  Effect.gen(function* () {
    const { revision, environment } = yield* Deployment.Current;
    const worktree = yield* Worktree.name;

    return {
      "System.info": () =>
        Effect.map(DateTime.now, (serverTime) =>
          System.Info.make({ revision, environment, serverTime, worktree }),
        ),
      "Mail.captured": () => Mail.captured,
    };
  }),
);

/** Effect RPC over HTTP POST at `Api.path`. */
export const layer = RpcServer.layerHttp({
  group: Api.Rpcs,
  path: Api.path,
  protocol: "http",
}).pipe(
  Layer.provide([
    handlers,
    Shortcuts.handlers,
    PersonaSignIn.handlers,
    KeyCalls.handlers,
    Deletion.handlers,
    SignedInDevices.handlers,
    WaysIn.handlers,
    Redemption.handlers,
    CrashReports.handlers,
    Busy.layer,
    PhotoAccounts.handlers.pipe(Layer.provide([S3Bucket.layer, PhotoAccounts.layer])),
    Api.serialization,
  ]),
);

export * as Rpc from "./Rpc.ts";

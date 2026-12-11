import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { DeviceOwner } from "./DeviceOwner.ts";

// A browser offers no check of the device's owner except WebAuthn, which would need a passkey made
// only for this. The notebook also sits in the browser's profile, where anyone using that profile
// reads it with the developer tools, so a lock screen would promise more than it holds.

export const layer = Layer.succeed(DeviceOwner.Service)({
  method: Effect.succeed("unsupported"),
  confirm: () =>
    Effect.fail(DeviceOwner.Refused.make({ reason: "failed", detail: "no check in a browser" })),
});

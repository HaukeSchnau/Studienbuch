import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// The platform's own check that the person holding the device is its owner: Face ID, Touch ID, a
// fingerprint or face, or the device's screen lock, through expo-local-authentication on the
// phones (`platform.ts`). A browser has no such check without a passkey of its own
// (`platform.web.ts`).

export * as DeviceOwner from "./DeviceOwner.ts";

/**
 * How this device checks its owner: `face-id` or `touch-id` on an iPhone, `biometrics` (a
 * fingerprint or face) on Android, `code` where the device has only its screen lock, `none` where
 * it has none, and `unsupported` in a browser.
 */
export type Method = "face-id" | "touch-id" | "biometrics" | "code" | "none" | "unsupported";

/**
 * The check didn't confirm the owner. `cancelled`: the person or the system closed it. `no-lock`:
 * the device has no screen lock. `lockout`: too many tries, until the device itself is unlocked.
 * `failed`: anything else, with the platform's `detail`.
 */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "DeviceOwner.Refused",
  {
    reason: Schema.Literals(["cancelled", "no-lock", "lockout", "failed"]),
    detail: Schema.String,
  },
) {}

export class Service extends Context.Service<
  Service,
  {
    /** How the device checks its owner now. It changes when the owner changes the device's lock. */
    readonly method: Effect.Effect<Method>;
    /**
     * Asks for Face ID, a fingerprint or face, with the device's screen lock as the way past one
     * that fails. `prompt` is the line the system's sheet shows.
     */
    readonly confirm: (prompt: string) => Effect.Effect<void, Refused>;
  }
>()("@stu/app/infra/device-owner/DeviceOwner/Service") {}

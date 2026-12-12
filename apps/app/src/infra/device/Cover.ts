import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { requireOptionalNativeModule } from "expo";

// The app switcher's cover through modules/app-cover on iOS and Android, lifted through `CoverMark`.
// A browser has neither the module nor an app lock, so there it does nothing.

export * as Cover from "./Cover.ts";

interface Native {
  readonly protect: (on: boolean) => Promise<void>;
}

const native = Option.fromNullishOr(requireOptionalNativeModule<Native>("AppCover"));

let protecting = false;

/** Whether the app is covered as it leaves the screen (`protect`). */
export const isProtecting = () => protecting;

/**
 * While `on`, the app is covered each time it leaves the screen, before the system takes its
 * picture for the app switcher, until `CoverMark` reports the views of its return mounted. A build
 * without the module does nothing.
 */
export const protect = (on: boolean) =>
  Option.match(native, {
    onNone: () => Effect.void,
    onSome: (module) =>
      Effect.suspend(() => {
        protecting = on;

        return Effect.promise(() => module.protect(on));
      }),
  });

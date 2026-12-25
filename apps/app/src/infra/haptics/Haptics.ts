import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export * as Haptics from "./Haptics.ts";

/** What the hand feels, by what happened. One event plays one (roadmap design/new-look.md). */
export type Haptic =
  /** Another week, day, tab, lesson or Halbjahr. */
  | "tick"
  /** Something is taken, a sheet opens or closes, an undo. */
  | "light"
  /** A swipe passes its threshold, the last homework is done. */
  | "firm"
  /** A homework is done, a signature is given. */
  | "success";

/** The phone's haptics. `platform.ts` plays them, and `platform.web.ts` is silent. */
export class Service extends Context.Service<
  Service,
  { readonly play: (haptic: Haptic) => Effect.Effect<void> }
>()("@stu/app/infra/haptics/Haptics/Service") {}

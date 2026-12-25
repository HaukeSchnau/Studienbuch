import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// Where a step that waits for a mailed code is kept, so a reload or the OS ending the app comes back
// to the code: a phone's database (`StepDatabase`), which goes with the app, and in a browser the
// tab's sessionStorage, which goes with the tab. Neither reaches another device. `step-store.ts`
// and `step-store.web.ts` provide it.

export * as PendingStep from "./PendingStep.ts";

/** What waits: a sign-up (`Account`), or an address for the signed-in account (`Address`). */
export type Name = "sign-up" | "address";

/** One text entry per step, which never holds a password. */
export class Store extends Context.Service<
  Store,
  {
    readonly get: (step: Name) => Effect.Effect<Option.Option<string>, Unavailable>;
    readonly set: (step: Name, text: string) => Effect.Effect<void, Unavailable>;
    /** Removing what isn't there succeeds. */
    readonly remove: (step: Name) => Effect.Effect<void, Unavailable>;
  }
>()("@stu/app/infra/auth/PendingStep/Store") {}

export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("PendingStep.Unavailable", { cause: Schema.Defect() }) {}

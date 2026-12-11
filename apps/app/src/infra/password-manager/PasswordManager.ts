import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

// The password manager the platform offers, for the Notfallkarte (recovery.md, section 3): iOS and
// Android through modules/recovery-code in `platform.ts`. The web has none in `platform.web.ts`,
// where the card goes out as a PDF.

export * as PasswordManager from "./PasswordManager.ts";

/** The person closed the system's sheet. Nothing changed. */
export class Cancelled extends Schema.TaggedError<Cancelled, { readonly brand: unique symbol }>()(
  "PasswordManager.Cancelled",
  {},
) {}

/** The password manager holds no password of this app. */
export class Empty extends Schema.TaggedError<Empty, { readonly brand: unique symbol }>()(
  "PasswordManager.Empty",
  {},
) {}

/** The device has no password manager set up that takes the app's passwords. */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("PasswordManager.Unavailable", {}) {}

/** The platform refused for another reason. `detail` is its own. */
export class Failed extends Schema.TaggedError<Failed, { readonly brand: unique symbol }>()(
  "PasswordManager.Failed",
  { detail: Schema.String },
) {}

export interface Entry {
  /** What the list shows the entry as. */
  readonly user: string;
  readonly password: Redacted.Redacted;
}

/** Why a save or a pick didn't go through. */
export type Problem = Cancelled | Empty | Unavailable | Failed;

export interface Store {
  /**
   * Whether the platform says how a save or a pick ended. Android's Credential Manager returns once
   * the provider stored a password, and reports an empty list as `Empty`. iOS reports neither: from
   * 26.2 a save never says whether it landed, so the caller reads it back with `pick`, and an empty
   * list answers `Cancelled` at once, as a closed one does.
   */
  readonly tellsOutcome: boolean;
  /** `title` names the entry where the password manager shows one, as Apple's Passwords app does. */
  readonly save: (entry: Entry, title: string) => Effect.Effect<void, Problem>;
  /** The system's list of this app's saved passwords, and the one the person chose. */
  readonly pick: Effect.Effect<Entry, Problem>;
}

const Rejection = Schema.Struct({ code: Schema.String, message: Schema.optional(Schema.String) });

const decodeRejection = Schema.decodeUnknownOption(Rejection);

/** Sorts what the native module rejected with, by the code it sets. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a promise's rejection is unknown; the decoder below is the parser.
export const failure = (thrown: unknown): Problem => {
  const rejection = decodeRejection(thrown);
  const code = Option.map(rejection, (found) => found.code);

  if (Option.contains(code, "Cancelled")) return Cancelled.make();

  if (Option.contains(code, "Empty")) return Empty.make();

  if (Option.contains(code, "Unavailable")) return Unavailable.make();

  return Failed.make({
    detail: Option.match(rejection, {
      onNone: () => "unknown",
      onSome: (found) => `${found.code}: ${found.message ?? ""}`,
    }),
  });
};

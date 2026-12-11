import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { Platform } from "react-native";

import { native } from "../../../modules/recovery-code/index.ts";
import { PasswordManager } from "./PasswordManager.ts";

// The platform's reason, which carries only its error domain and code.
const logFailed = <A>(effect: Effect.Effect<A, PasswordManager.Problem>) =>
  Effect.tapErrorTag(effect, "PasswordManager.Failed", ({ detail }) =>
    Effect.logWarning("The password manager failed", detail),
  );

/** The phone's password manager, where the build can reach one (`canSavePasswords`). */
export const passwordManager = Option.map(
  Option.filter(native, (module) => module.canSavePasswords()),
  (module): PasswordManager.Store => ({
    tellsOutcome: Platform.OS === "android",
    save: ({ user, password }, title) =>
      Effect.tryPromise({
        try: () => module.save(user, Redacted.value(password), title),
        catch: PasswordManager.failure,
      }).pipe(logFailed),
    pick: Effect.tryPromise({ try: () => module.pick(), catch: PasswordManager.failure }).pipe(
      Effect.map(({ user, password }) => ({ user, password: Redacted.make(password) })),
      logFailed,
    ),
  }),
);

import * as Option from "effect/Option";
import { requireOptionalNativeModule } from "expo";

/**
 * The native half beside this file. A rejection carries its reason as `code`: Cancelled, Empty,
 * Unavailable or Failed (src/infra/password-manager/PasswordManager.ts sorts them).
 */
export interface RecoveryCodeModule {
  /** Android always; iOS only in a build with an associated domain. */
  readonly canSavePasswords: () => boolean;
  readonly save: (user: string, password: string, title: string) => Promise<void>;
  /** The system's list of this app's saved passwords, and the one the person chose. */
  readonly pick: () => Promise<{ readonly user: string; readonly password: string }>;
  /** Opens the print sheet with a PDF as base64. */
  readonly print: (pdf: string, name: string) => Promise<void>;
}

/** The module, in a native build that has it. */
export const native = Option.fromNullishOr(
  requireOptionalNativeModule<RecoveryCodeModule>("RecoveryCode"),
);

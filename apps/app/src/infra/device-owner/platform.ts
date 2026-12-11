import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  AuthenticationType,
  authenticateAsync,
  getEnrolledLevelAsync,
  type LocalAuthenticationError,
  SecurityLevel,
  supportedAuthenticationTypesAsync,
} from "expo-local-authentication";
import { Platform } from "react-native";

import { DeviceOwner } from "./DeviceOwner.ts";

// iOS evaluates LAPolicyDeviceOwnerAuthentication, and Android shows BiometricPrompt with the
// device credential allowed. Both fall back to the device's screen lock by themselves, also where
// no face or finger is enrolled.

const method = Effect.promise(async (): Promise<DeviceOwner.Method> => {
  const level = await getEnrolledLevelAsync();

  if (level === SecurityLevel.NONE) return "none";

  if (level === SecurityLevel.SECRET) return "code";

  if (Platform.OS !== "ios") return "biometrics";

  const types = await supportedAuthenticationTypesAsync();

  return types.includes(AuthenticationType.FACIAL_RECOGNITION) ? "face-id" : "touch-id";
});

const reasons: Partial<Record<LocalAuthenticationError, DeviceOwner.Refused["reason"]>> = {
  user_cancel: "cancelled",
  system_cancel: "cancelled",
  app_cancel: "cancelled",
  not_enrolled: "no-lock",
  passcode_not_set: "no-lock",
  lockout: "lockout",
};

const confirm = (prompt: string) =>
  Effect.promise(() => authenticateAsync({ promptMessage: prompt, cancelLabel: "Abbrechen" })).pipe(
    Effect.flatMap((result) =>
      result.success
        ? Effect.void
        : Effect.fail(
            DeviceOwner.Refused.make({
              reason: reasons[result.error] ?? "failed",
              detail: result.error,
            }),
          ),
    ),
  );

export const layer = Layer.succeed(DeviceOwner.Service)({ method, confirm });

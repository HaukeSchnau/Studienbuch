import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Expo from "expo-haptics";

import { Haptics } from "./Haptics.ts";

const plays = {
  tick: () => Expo.selectionAsync(),
  light: () => Expo.impactAsync(Expo.ImpactFeedbackStyle.Light),
  firm: () => Expo.impactAsync(Expo.ImpactFeedbackStyle.Medium),
  success: () => Expo.notificationAsync(Expo.NotificationFeedbackType.Success),
};

/** The phone's own haptics. A phone without them, or with them turned off, stays still. */
export const layer = Layer.succeed(Haptics.Service)({
  play: (haptic) => Effect.ignore(Effect.tryPromise(plays[haptic])),
});

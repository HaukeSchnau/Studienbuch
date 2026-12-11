import type { ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";

import { useAnnounce } from "./useAnnounce.ts";

export interface AlertProps {
  /** What a screen reader says as the box shows, such as its title and reason as sentences. */
  readonly announcement: string;
  /**
   * False keeps the phones quiet, as for a box on a screen behind another, which shows the same box.
   * It is read out once this turns true.
   */
  readonly announce?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

/**
 * A box that a screen reader reads out as soon as it shows, and again when `announcement` changes,
 * for a refusal or a problem under the button that failed. React Native 0.88 gives `role="alert"`
 * no meaning on iOS and only a role description on Android, so the phones get an announcement. On
 * the web, the alert role and an assertive live region read the box itself.
 */
export function Alert({ announcement, announce = true, style, children }: AlertProps) {
  useAnnounce(announce ? announcement : undefined);

  return (
    <View role="alert" aria-live={Platform.OS === "web" ? "assertive" : undefined} style={style}>
      {children}
    </View>
  );
}

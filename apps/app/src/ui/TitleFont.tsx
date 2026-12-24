import { Nunito_900Black } from "@expo-google-fonts/nunito/900Black";
import { Theme } from "@stu/ui/Theme";
import { useFonts } from "expo-font";
import type { ReactNode } from "react";

/**
 * Draws the app once Nunito Black, the titles' weight, is loaded. The builds don't embed it: that
 * would change their native fingerprint and keep updates from the phones. When it can't load, the
 * titles fall back to the system's font and the app draws all the same.
 */
export function TitleFont({ children }: { readonly children: ReactNode }) {
  const [loaded, error] = useFonts({ [Theme.blackFontFamily]: Nunito_900Black });

  return loaded || error !== null ? children : null;
}

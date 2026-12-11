import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Platform } from "react-native";

// How the tabs' stacks present their screens, so every tab draws a page over the hero and a sheet
// the same way.

export * as StackOptions from "./StackOptions.ts";

/**
 * A page whose hero carries its title. On iOS the header adds only the way back over it; the web
 * and Android draw "Zurück" in the hero (HeroScreen's `back`).
 */
export const overHero = {
  headerShown: Platform.OS === "ios",
  headerTransparent: true,
  headerTitle: "",
  headerTintColor: "#FFFFFF",
} as const;

/**
 * A sheet's options by its title. The phones present the system's sheet, which closes on a swipe
 * down; the web keeps the page below and draws its own sheet over it (ui/Sheet.web.tsx).
 */
export const useSheet = () => {
  const { color } = Theme.useTheme();

  return (title: string) =>
    Platform.OS === "web"
      ? {
          title,
          headerShown: false,
          presentation: "transparentModal" as const,
          animation: "fade" as const,
        }
      : {
          title,
          headerShown: false,
          presentation: "formSheet" as const,
          sheetAllowedDetents: [1],
          sheetGrabberVisible: true,
          sheetCornerRadius: Tokens.radius.panel,
          contentStyle: { backgroundColor: color.surface },
        };
};

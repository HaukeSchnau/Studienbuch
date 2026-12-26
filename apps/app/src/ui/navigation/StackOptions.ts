import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Platform } from "react-native";

// How the tabs' stacks present their screens, so every tab draws a page and a sheet the same way.

export * as StackOptions from "./StackOptions.ts";

/**
 * A page that draws its title itself. On iOS the header adds only the way back over it; the web and
 * Android draw "Zurück" above the title (HeroScreen's `back`).
 */
export const overHero = {
  headerShown: Platform.OS === "ios",
  headerTransparent: true,
  headerTitle: "",
} as const;

/**
 * A sheet's options by its title. The phones present the system's sheet, which closes on a swipe
 * down; the web keeps the page below and draws its own sheet over it (ui/Sheet.web.tsx).
 */
export const useSheet = () => {
  const { color } = Theme.useTheme();

  /** `fitted`: as tall as its content, for a `Sheet` with a `footer`. Else as tall as the screen. */
  return (title: string, fitted = false) =>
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
          sheetAllowedDetents: fitted ? ("fitToContents" as const) : [1],
          sheetGrabberVisible: true,
          sheetCornerRadius: Tokens.radius.panel,
          contentStyle: { backgroundColor: fitted ? color.sheet : color.surface },
        };
};

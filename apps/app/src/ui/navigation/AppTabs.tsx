import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { NativeTabs } from "expo-router/native-tabs";
import { Platform, useColorScheme } from "react-native";

/**
 * The system tab bar: Liquid Glass on iOS, a Material navigation bar on Android. Brand colour marks
 * the selected tab only; on Android our static scheme replaces Material You (D48). At large text,
 * Android's labels would truncate, so its bar shows the icons alone, which still say their names.
 */
export function AppTabs() {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const chrome = Tokens.androidChrome[scheme];
  const large = useLargeText();

  return (
    <NativeTabs
      minimizeBehavior="automatic"
      {...Platform.select({
        ios: { tintColor: Tokens.color[scheme].accent },
        default: {
          backgroundColor: chrome.container,
          indicatorColor: chrome.indicator,
          rippleColor: chrome.ripple,
          labelVisibilityMode: large ? "unlabeled" : "auto",
          iconColor: { default: Tokens.color[scheme].inkSoft, selected: chrome.onIndicator },
          labelStyle: {
            default: { color: Tokens.color[scheme].inkSoft },
            selected: { color: chrome.onIndicator },
          },
        },
      })}
    >
      <NativeTabs.Trigger name="(uebersicht)">
        <NativeTabs.Trigger.Icon
          sf={{ default: "house", selected: "house.fill" }}
          md={{ default: "home", selected: "home_filled" }}
        />
        <NativeTabs.Trigger.Label>Übersicht</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(woche)">
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_today" />
        <NativeTabs.Trigger.Label>Meine Woche</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(noten)">
        <NativeTabs.Trigger.Icon
          sf={{ default: "medal", selected: "medal.fill" }}
          md="workspace_premium"
        />
        <NativeTabs.Trigger.Label>Noten</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(profil)">
        <NativeTabs.Trigger.Icon
          sf={{ default: "person", selected: "person.fill" }}
          md={{ default: "person_outline", selected: "person" }}
        />
        <NativeTabs.Trigger.Label>Profil</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

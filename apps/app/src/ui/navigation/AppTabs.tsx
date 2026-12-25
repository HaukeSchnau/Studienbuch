import { Tokens } from "@stu/ui/Tokens";
import { NativeTabs } from "expo-router/native-tabs";
import { useColorScheme } from "react-native";

/**
 * iOS's own tab bar, in Liquid Glass. Brand colour marks the selected tab only. Android and the web
 * have ours (BarTabs.tsx).
 */
export function AppTabs() {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";

  return (
    <NativeTabs minimizeBehavior="automatic" tintColor={Tokens.color[scheme].accent}>
      <NativeTabs.Trigger name="(uebersicht)">
        <NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} />
        <NativeTabs.Trigger.Label>Übersicht</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(woche)">
        <NativeTabs.Trigger.Icon sf="calendar" />
        <NativeTabs.Trigger.Label>Meine Woche</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(noten)">
        <NativeTabs.Trigger.Icon sf={{ default: "medal", selected: "medal.fill" }} />
        <NativeTabs.Trigger.Label>Noten</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(profil)">
        <NativeTabs.Trigger.Icon sf={{ default: "person", selected: "person.fill" }} />
        <NativeTabs.Trigger.Label>Profil</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

import { Tokens } from "@stu/ui/Tokens";
import { NativeTabs } from "expo-router/native-tabs";
import type { FC, ReactNode } from "react";
import { useColorScheme } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isIPad } from "../is-ipad.ts";
import { UnderMenu } from "../useMenuLine.ts";
import { PageFrame } from "./PageFrame.tsx";

export interface AppTabsProps {
  /** Who is signed in, at the foot of the wide web page's rail. The bars leave it out. */
  readonly student: ReactNode;
}

/**
 * iOS's own tab bar, in Liquid Glass. Brand colour marks the selected tab only. Android and the web
 * have ours (BarTabs.tsx).
 */
export const AppTabs: FC<AppTabsProps> = () => {
  const { left: dots } = useSafeAreaInsets({ cornerAdaptation: "horizontal" });
  const scheme = useColorScheme() === "dark" ? "dark" : "light";

  return (
    <PageFrame>
      <UnderMenu value={isIPad ? { dots } : undefined}>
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
      </UnderMenu>
    </PageFrame>
  );
};

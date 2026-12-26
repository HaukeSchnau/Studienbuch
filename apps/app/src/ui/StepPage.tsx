import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { Href } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "./HeroScreen.tsx";

export interface StepPageProps {
  readonly title: string;
  /** Where back leads when nothing lies behind the page, as after a reload. */
  readonly back: Href;
  readonly lead?: string | undefined;
  /** The foot: what is still open, and the one button that ends the step. */
  readonly action?: ReactNode;
  /** What is chosen or typed, on sheets of paper. */
  readonly children?: ReactNode;
}

/**
 * A step as a page of the app: on the canvas with the way back above its title, unlike the first start's
 * `Scene` on the way in. Leaving it is the way back, so it needs no "Abbrechen".
 */
export function StepPage({ title, back, lead, action, children }: StepPageProps) {
  const { color } = Theme.useTheme();

  return (
    <HeroScreen title={title} back={back} bar={{}}>
      <View style={styles.page}>
        {lead === undefined ? null : (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {lead}
          </Text>
        )}
        {children}
        {action}
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({ page: { gap: Tokens.space.lg } });

import type { PageBarProps } from "@stu/ui/PageBar";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import type { Href } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "./HeroScreen.tsx";

export interface StepPageProps {
  readonly title: string;
  /** Where back leads when nothing lies behind the page, as after a reload. */
  readonly back: Href;
  readonly lead?: string | undefined;
  /** The word that drops what was changed. */
  readonly leave?: PageBarProps["leave"];
  /** What the last press of the button ran into, right above it. */
  readonly problem?: ReactNode;
  /** The foot: what is still open, and the one button that ends the step. */
  readonly action?: ReactNode;
  /** What is chosen or typed, on a sheet of paper. */
  readonly children?: ReactNode;
}

/**
 * A step as a page of the app: on the canvas with the way back above its title, unlike the first start's
 * `Scene` on the way in. As there, the button stays in view, but at large text it scrolls along, or
 * it would leave no room for what it's about. The way back keeps what was changed.
 */
export function StepPage({ title, back, lead, leave, problem, action, children }: StepPageProps) {
  const { color } = Theme.useTheme();
  const large = useLargeFont();

  const foot =
    action === undefined ? undefined : (
      <View style={styles.foot}>
        {problem}
        {action}
      </View>
    );

  return (
    <HeroScreen title={title} back={back} bar={{ leave }} field foot={large ? undefined : foot}>
      <View style={styles.page}>
        {lead === undefined ? null : (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            {lead}
          </Text>
        )}
        {children}
        {large ? foot : null}
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  page: { gap: Tokens.space.lg },
  foot: { gap: Tokens.space.sm },
});

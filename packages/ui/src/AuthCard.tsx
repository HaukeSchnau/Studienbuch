import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { Frame } from "./Frame.ts";
import { Arrive } from "./Arrive.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

export interface AuthCardProps {
  /** What sits above the card, such as the logo. */
  readonly above?: ReactNode;
  /** What sits below the card, such as the legal links. */
  readonly below?: ReactNode;
  readonly children: ReactNode;
}

/**
 * The one white card of a sign-in or setup step. On phones it takes its new size in the same frame
 * as its content, so a button never shows anywhere but where a press lands. Easing it needs the
 * card's place on screen, which Reanimated's layout transitions don't report. AuthCard.web.tsx
 * eases it in the browser.
 */
export function AuthCard({ above, below, children }: AuthCardProps) {
  const { color, elevation } = Theme.useTheme();
  const { width } = Frame.useFrame();

  return (
    <>
      {above}
      <View>
        <Arrive
          delay={110}
          style={[
            styles.surface,
            {
              backgroundColor: color.surface,
              outlineColor: color.cardEdge,
              boxShadow: elevation.raised,
            },
          ]}
        />
        <Arrive from="here" delay={110}>
          <View style={width >= wide ? styles.contentWide : styles.content}>{children}</View>
        </Arrive>
      </View>
      {below}
    </>
  );
}

// The card's padding grows from the old web's `sm` breakpoint.
const wide = 640;

const styles = StyleSheet.create({
  surface: {
    ...StyleSheet.absoluteFill,
    borderRadius: Tokens.radius.panel,
    // The dark card's hairline, drawn outside so it takes no room from the old web's padding.
    outlineStyle: "solid",
    outlineWidth: 1,
  },
  content: { padding: Tokens.space.xl },
  contentWide: { padding: Tokens.space.xxl },
});

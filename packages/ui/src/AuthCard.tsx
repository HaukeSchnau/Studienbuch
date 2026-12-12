import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { Arrive } from "./Arrive.tsx";
import { Grow } from "./Grow.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useHeight } from "./useHeight.ts";

export interface AuthCardProps {
  /** What sits above the card, such as the logo. It rides the card's top edge. */
  readonly above?: ReactNode;
  /** What sits below the card, such as the legal links. It rides the card's bottom edge. */
  readonly below?: ReactNode;
  readonly children: ReactNode;
}

/**
 * The one white card of a sign-in or setup step, which grows or shrinks to its content in 300 ms.
 * The content stands where it ends up from its first frame, so a button never moves under a press:
 * the layout takes the final height at once, and only the surface and what sits above and below it
 * ease around the content, whose edges the surface clips. Dark cards lift by a hairline.
 */
export function AuthCard({ above, below, children }: AuthCardProps) {
  const { color, elevation } = Theme.useTheme();
  const { width } = useWindowDimensions();
  const top = useHeight();
  const content = useHeight();
  const bottom = useHeight();

  // Until all three are measured, everything lies in the flow at its natural height.
  const height =
    top.height === undefined || content.height === undefined || bottom.height === undefined
      ? undefined
      : Math.ceil(top.height + content.height + bottom.height);

  const placed = height !== undefined;

  return (
    <View style={placed ? { height } : null}>
      <View style={placed ? styles.centred : null}>
        <Grow height={height}>
          <View {...top.props}>{above}</View>
          <View style={placed ? styles.fill : null}>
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
            <Arrive from="here" delay={110} style={placed ? styles.window : null}>
              <View {...content.props} style={width >= wide ? styles.contentWide : styles.content}>
                {children}
              </View>
            </Arrive>
          </View>
          <View {...bottom.props}>{below}</View>
        </Grow>
      </View>
    </View>
  );
}

// The card's padding grows from the old web's `sm` breakpoint.
const wide = 640;

const styles = StyleSheet.create({
  // Centres the easing card on the content's final place; a taller one overflows both ways.
  centred: { ...StyleSheet.absoluteFill, justifyContent: "center" },
  fill: { flex: 1 },
  surface: {
    ...StyleSheet.absoluteFill,
    borderRadius: Tokens.radius.panel,
    // The dark card's hairline, drawn outside so it takes no room from the old web's padding.
    outlineStyle: "solid",
    outlineWidth: 1,
  },
  window: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    overflow: "hidden",
    borderRadius: Tokens.radius.panel,
  },
  content: { padding: Tokens.space.xl },
  contentWide: { padding: Tokens.space.xxl },
});

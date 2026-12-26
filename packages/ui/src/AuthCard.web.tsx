import { StyleSheet, View } from "react-native";

import { Frame } from "./Frame.ts";
import { Arrive } from "./Arrive.tsx";
import type { AuthCardProps } from "./AuthCard.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { useHeight } from "./useHeight.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/**
 * AuthCard.tsx on the web. The layout takes the content's final height at once, measured before the
 * browser paints (useHeight.web.ts), and the card eases to it in a CSS transition, as the Flutter
 * app's AnimatedSize did; with reduced motion it takes it at once.
 */
export function AuthCard({ above, below, children }: AuthCardProps) {
  const { color, elevation } = Theme.useTheme();
  const { width } = Frame.useFrame();
  const still = useReducedMotion();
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
        <View style={[placed ? { height } : null, still ? null : styles.grow]}>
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
        </View>
      </View>
    </View>
  );
}

// The card's padding grows from the old web's `sm` breakpoint.
const wide = 640;

const styles = StyleSheet.create({
  grow: {
    transitionProperty: "height",
    transitionDuration: "300ms",
    transitionTimingFunction: "ease-in-out",
  },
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

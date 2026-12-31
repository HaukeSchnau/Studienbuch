import type { ReactNode } from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";

import { Theme } from "./Theme.ts";
import { useLayout } from "./useLayout.ts";
import { useWalk } from "./useWalk.ts";
import { hasRoom } from "./way.ts";
import { WayGround, WayLine, wayStyles } from "./WayGround.tsx";

export interface WayProps {
  /** The screen's width. */
  readonly width: number;
  /** Where the walker comes from and where it stops, as shares of the width. */
  readonly from: number;
  readonly to: number;
  /** Who walks, `walker.size` large. */
  readonly children: ReactNode;
}

export interface SkyFadeProps {
  readonly edge: "top" | "bottom";
  readonly into?: string;
}

/**
 * The wave as a way: someone walks along its line to where this step stands, and the line behind it
 * turns blue. Decoration for a screen reader. In a column it is the first to give way: it flattens to
 * a strip before what stands above has to scroll. The walker keeps its size, so it leaves a wave that
 * has no room for it.
 */
export function Way({ width, from, to, children }: WayProps) {
  const { feet, body, gone } = useWalk(from, to);
  const { layout, onLayout } = useLayout();
  const room = layout !== undefined && hasRoom(layout.height, to);

  return (
    <View aria-hidden pointerEvents="none" onLayout={onLayout} style={wayStyles.way}>
      <SkyFade edge="bottom" />
      <WayGround width={width} />
      <Animated.View style={[wayStyles.gone, gone]}>
        <WayLine width={width} />
      </Animated.View>
      <Animated.View style={[wayStyles.feet, feet, room ? null : wayStyles.away]}>
        <Animated.View style={[wayStyles.walker, body]}>{children}</Animated.View>
      </Animated.View>
    </View>
  );
}

/** An edge of the sky, or of the ground in `into`, where what scrolls fades into it instead of being cut. */
export function SkyFade({ edge, into }: SkyFadeProps) {
  const { color } = Theme.useTheme();
  const ground = into ?? color.hero;

  return (
    <View
      style={[
        edge === "top" ? wayStyles.fadeIn : wayStyles.fade,
        { backgroundImage: `linear-gradient(to ${edge}, ${ground}00, ${ground})` },
      ]}
    />
  );
}

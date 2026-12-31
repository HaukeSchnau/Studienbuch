import { View } from "react-native";

import { Theme } from "./Theme.ts";
import { useLayout } from "./useLayout.ts";
import { useWalk } from "./useWalk.web.ts";
import { hasRoom, stride } from "./way.ts";
import type { SkyFadeProps, WayProps } from "./Way.tsx";
import { WayGround, WayLine, wayStyles } from "./WayGround.tsx";

/** Way.tsx on the web, with frames of its own, so the web loads no Reanimated. */
export function Way({ width, from, to, children }: WayProps) {
  const { feet, body, gone, start } = useWalk(from, to);
  const { layout, onLayout } = useLayout();
  const room = layout !== undefined && hasRoom(layout.height, to);
  const { x, ground } = stride(start, start, 1);

  return (
    <View aria-hidden onLayout={onLayout} style={[wayStyles.way, { pointerEvents: "none" }]}>
      <SkyFade edge="bottom" />
      <WayGround width={width} />
      <View ref={gone} style={[wayStyles.gone, { width: `${String(Math.max(0, x) * 100)}%` }]}>
        <WayLine width={width} />
      </View>
      <View
        ref={feet}
        style={[
          wayStyles.feet,
          { left: `${String(x * 100)}%`, top: `${String(ground * 100)}%` },
          room ? null : wayStyles.away,
        ]}
      >
        <View ref={body} style={wayStyles.walker}>
          {children}
        </View>
      </View>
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
        { backgroundImage: `linear-gradient(to ${edge}, transparent, ${ground})` },
      ]}
    />
  );
}

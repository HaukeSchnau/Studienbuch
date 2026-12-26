import type { ReactNode } from "react";
import { View } from "react-native";

import { Glide } from "./Glide.tsx";
import { type Landing, useLands } from "./useLands.ts";

export interface LandsProps extends Landing {
  readonly children: ReactNode;
}

/**
 * Something that flies from its old place on the page to this one as the page changes, such as a course's
 * sticker to its row. Its own place is empty until it knows the way. With reduced motion it is just there.
 */
export function Lands({ children, ...landing }: LandsProps) {
  const { ref, onLayout, way } = useLands(landing);

  return (
    <View ref={ref} collapsable={false} onLayout={onLayout}>
      {way === undefined ? (
        <View style={{ opacity: 0 }}>{children}</View>
      ) : (
        <Glide spring="stickerOut" x={way.x} y={way.y}>
          {children}
        </Glide>
      )}
    </View>
  );
}

import { Fall } from "@stu/ui/Fall";
import { useLayout } from "@stu/ui/useLayout";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { Shower } from "./Shower.ts";
import { useShowerEnd } from "./useShowerEnd.ts";

/**
 * The snow, from the finest and slowest flakes to the largest and nearest: how far a layer falls
 * while one block of the shower enters, and the flakes in that block on a phone's width.
 */
const layers = [
  { seed: 7, size: 1.2, height: 200, flakes: 6 },
  { seed: 31, size: 2, height: 306, flakes: 8 },
  { seed: 59, size: 2.9, height: 452, flakes: 8 },
];

/** The points the slowest layer falls in a second. */
const slowest = 200 / Shower.seconds;

/** The flakes of one block, strewn over `width`: the same ones each time that block is drawn. */
const strewn = (width: number, layer: (typeof layers)[number], { id }: Shower.Block) => {
  const count = Math.round((layer.flakes * width) / 393);

  return Array.from({ length: count }, (_, index) => {
    // Steps by the golden ratio and by the root of two never line up.
    const step = layer.seed + id * count + index;
    const size = 2 * layer.size * (0.8 + ((index * 7) % 5) / 10);

    return {
      step,
      place: {
        width: size,
        height: size,
        borderRadius: size / 2,
        left: ((step * 0.618034) % 1) * width - size / 2,
        top: ((step * 0.414214) % 1) * layer.height,
      },
    };
  });
};

export interface HolidaySkyProps {
  /** What falls. Without blocks it paints nothing. */
  readonly shower: Shower.Shower;
  /** The last flake should have crossed the sky, which takes it `crossing` seconds. */
  readonly onEnd: (crossing: number) => void;
}

/**
 * Snow over the hero in the winter holidays (D147). It ends by itself (`Shower`), because it would
 * cost battery for as long as the screen is open. A `Veil` behind the words keeps them readable, and
 * the wave's own ground covers what falls past the line.
 */
export function HolidaySky({ shower, onEnd }: HolidaySkyProps) {
  const { layout, onLayout } = useLayout();
  const window = useWindowDimensions();
  // The hero is narrower than the window beside the web's rail.
  const width = layout?.width ?? window.width;
  const crossing = (layout?.height ?? window.height) / slowest;

  useShowerEnd({ shower, crossing, onEnd: () => onEnd(crossing) });

  return (
    <View
      aria-hidden
      pointerEvents="none"
      // A browser gives a screen behind another tab no size. Its flakes stay as they are.
      onLayout={(event) => {
        if (event.nativeEvent.layout.width > 0) onLayout(event);
      }}
      style={styles.sky}
    >
      {shower.blocks.length === 0
        ? null
        : layers.map((layer) => (
            <Fall
              key={layer.seed}
              height={layer.height}
              seconds={Shower.seconds}
              runs={shower.rests === undefined}
            >
              {shower.blocks.map((block) => (
                <View
                  key={block.id}
                  style={{ position: "absolute", top: -(block.at + 1) * layer.height }}
                >
                  {strewn(width, layer, block).map(({ step, place }) => (
                    <View key={step} style={[styles.flake, place]} />
                  ))}
                </View>
              ))}
            </Fall>
          ))}
    </View>
  );
}

const styles = StyleSheet.create({
  sky: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
  flake: { position: "absolute", backgroundColor: "#FFFFFF" },
});

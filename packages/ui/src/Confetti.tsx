import { StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import type { Bit } from "./confetti.ts";
import { type Flight, useFlight, useBit } from "./useFlight.ts";
import { useOrigin } from "./useOrigin.ts";

/** One throw, from a place in the window. */
export interface Burst {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly bits: ReadonlyArray<Bit>;
}

export interface ConfettiProps {
  readonly bursts: ReadonlyArray<Burst>;
  /** A throw's last bit has faded. */
  readonly onLanded: (id: number) => void;
}

/** The paper in the air, over the view it lies in. `useConfetti` throws it. */
export function Confetti({ bursts, onLanded }: ConfettiProps) {
  const { ref, origin } = useOrigin(bursts.length > 0);

  return (
    <View ref={ref} aria-hidden pointerEvents="none" style={StyleSheet.absoluteFill}>
      {origin === undefined
        ? null
        : bursts.map((burst) => (
            <Flying
              key={burst.id}
              burst={{ ...burst, x: burst.x - origin.x, y: burst.y - origin.y }}
              onLanded={() => onLanded(burst.id)}
            />
          ))}
    </View>
  );
}

function Flying({ burst, onLanded }: { readonly burst: Burst; readonly onLanded: () => void }) {
  const flight = useFlight(onLanded);

  return burst.bits.map((bit, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- the bits of one throw never change.
    <Paper key={index} bit={bit} x={burst.x} y={burst.y} flight={flight} />
  ));
}

function Paper({
  bit,
  x,
  y,
  flight,
}: {
  readonly bit: Bit;
  readonly x: number;
  readonly y: number;
  readonly flight: Flight;
}) {
  return (
    <Animated.View
      style={[
        styles.paper,
        {
          left: x - bit.size / 2,
          top: y - bit.size * 0.35,
          width: bit.size,
          height: bit.size * 0.7,
          backgroundColor: bit.color,
        },
        useBit(bit, flight),
      ]}
    />
  );
}

const styles = StyleSheet.create({ paper: { position: "absolute", borderRadius: 1.6 } });

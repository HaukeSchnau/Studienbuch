import { Drawing } from "@stu/ui/Drawing";
import { Drop } from "@stu/ui/Drop";
import { Shake } from "@stu/ui/Shake";
import { StyleSheet, View } from "react-native";

import { WayArt } from "./WayArt.ts";

/** The band round a closed notebook with its lock, for `NotebookCover`'s `over`. */
export function NotebookLock({
  size,
  up,
  falls = false,
  shakes = 0,
}: {
  readonly size: number;
  /** From the cover's bottom to the lock's middle. */
  readonly up: number;
  /** The lock falls off once this turns true, and the band goes. */
  readonly falls?: boolean;
  /** How often the lock held. It shakes each time this grows. */
  readonly shakes?: number;
}) {
  // The band runs through the lock's body, which is its lower half.
  const band = Math.round(size * 0.27);
  const middle = up - Math.round(size * 0.094);

  return (
    <>
      <Drop
        way="away"
        falls={falls}
        style={[styles.band, { bottom: middle - band / 2, height: band }]}
      />
      <View style={[styles.lock, { bottom: up - size / 2 }]}>
        <Drop way="down" falls={falls}>
          <Shake times={shakes}>
            <Drawing xml={WayArt.lock} size={size} />
          </Shake>
        </Drop>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  band: { position: "absolute", left: 0, right: 0, backgroundColor: "#FFC531" },
  lock: { position: "absolute", left: 0, right: 0, alignItems: "center" },
});

import { Drawing } from "@stu/ui/Drawing";
import { Swing } from "@stu/ui/Swing";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../infra/haptics/useHaptics.ts";
import { useRoomHeight } from "./KeyboardRoom.tsx";
import { useShort } from "./Scene.tsx";
import { WayArt } from "./WayArt.ts";

/**
 * The passkey as a key on a ring. It swings in, and a finger can push it. A decoration, so on a short
 * screen it gives way to the words and to what stands under them, and on a very short one it goes.
 */
export function KeyRing() {
  const haptic = useHaptics();
  const scale = useShort() ? 0.5 : 1;
  const room = useRoomHeight();
  const size = 128 * scale;

  // As on a small phone with its display zoomed, 320 by 568 points.
  if (room < 600) return null;

  return (
    <View aria-hidden style={[styles.ring, { height: 178 * scale }]}>
      <Drawing xml={WayArt.ring} size={78 * scale} />
      <Swing
        style={[styles.key, { top: 37 * scale, width: size, height: size }]}
        onPass={() => haptic("tick")}
      >
        <View style={styles.hanging}>
          <Drawing xml={WayArt.key} size={size} />
        </View>
      </Swing>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { alignItems: "center" },
  // It hangs from the ring's lowest point.
  key: { position: "absolute", transformOrigin: "50% 2px" },
  hanging: { transform: [{ rotate: "90deg" }] },
});

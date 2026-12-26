/// <reference lib="dom" />
import { createPortal } from "react-dom";
import { StyleSheet, View } from "react-native";

import type { ConfettiProps } from "./Confetti.tsx";
import { usePaper } from "./usePaper.web.ts";

/**
 * Confetti.tsx on the web: a canvas over the whole window while paper flies, so no scroll view clips
 * it. The layer's own view says where the throws are.
 */
export function Confetti({ air, bursts, onLanded }: ConfettiProps) {
  const canvas = usePaper({ air, bursts, onLanded });

  return (
    <View ref={air} aria-hidden pointerEvents="none" style={StyleSheet.absoluteFill}>
      {bursts.length === 0
        ? null
        : createPortal(
            <canvas
              ref={canvas}
              aria-hidden
              style={{
                position: "fixed",
                inset: 0,
                width: "100%",
                height: "100%",
                pointerEvents: "none",
                // Over react-native-web's Modal, which stands at 9999: a sheet throws paper too.
                zIndex: 10_000,
              }}
            />,
            document.body,
          )}
    </View>
  );
}

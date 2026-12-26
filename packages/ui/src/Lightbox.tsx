import { Image, Modal, StyleSheet, View } from "react-native";
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";

import { Drop } from "./Drop.tsx";
import type { LightboxProps } from "./lifting.ts";
import { useLightbox } from "./useLightbox.ts";

/**
 * Pictures from the page, one of them in the student's hand: it flies up from its place and fills the
 * window. Pulling it down puts it back, sideways goes to the next, two fingers or two taps enlarge it.
 */
export function Lightbox(props: LightboxProps) {
  const { label, pictures, index, leaving, onPutDown, onGone, children } = props;
  const picture = pictures[index];
  const { gesture, onLayout, frame, dim, over } = useLightbox(props);

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onPutDown}
    >
      <GestureHandlerRootView style={styles.stage}>
        <View accessibilityViewIsModal aria-label={label} onLayout={onLayout} style={styles.stage}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.dim, dim]} />
          <GestureDetector gesture={gesture}>
            <Animated.View collapsable={false} style={[styles.frame, frame]}>
              <Drop falls={leaving === "away"} onGone={onGone} style={styles.fills}>
                {picture === undefined ? null : (
                  <Image
                    source={{ uri: picture.uri }}
                    alt={picture.label}
                    resizeMode="cover"
                    style={styles.fills}
                  />
                )}
              </Drop>
            </Animated.View>
          </GestureDetector>
          <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, over]}>
            {children}
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: "hidden" },
  dim: { backgroundColor: "#0B1420" },
  frame: { position: "absolute", borderColor: "#FFFFFF" },
  fills: { width: "100%", height: "100%" },
});

import { Image, Modal, StyleSheet, View } from "react-native";

import { Drop } from "./Drop.tsx";
import type { LightboxProps } from "./lifting.ts";
import { useLightbox } from "./useLightbox.web.ts";

/** Lightbox.tsx on the web, with pointer events and CSS transitions. */
export function Lightbox(props: LightboxProps) {
  const { label, pictures, index, leaving, onPutDown, onGone, children } = props;
  const picture = pictures[index];
  const { frame, dim, over, onKeyDown, handlers } = useLightbox(props);

  return (
    <Modal transparent visible animationType="none" onRequestClose={onPutDown} aria-label={label}>
      <View onKeyDown={onKeyDown} style={styles.stage}>
        <View ref={dim} style={[StyleSheet.absoluteFill, styles.dim]} />
        <View ref={frame} {...handlers} style={styles.frame}>
          <Drop falls={leaving === "away"} onGone={onGone} style={styles.fills}>
            {picture === undefined ? null : (
              <Image
                source={{ uri: picture.uri }}
                // React Native for the web knows no `alt`, and names its own image by this.
                aria-label={picture.label}
                resizeMode="cover"
                style={styles.whole}
              />
            )}
          </Drop>
        </View>
        <View ref={over} style={[StyleSheet.absoluteFill, styles.over]}>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The browser neither scrolls nor zooms the page under a finger here.
  stage: { flex: 1, overflow: "hidden", touchAction: "none", userSelect: "none" },
  dim: { backgroundColor: "#0B1420", opacity: 0 },
  frame: {
    position: "absolute",
    opacity: 0,
    borderColor: "#FFFFFF",
  },
  // The frame takes the fingers, and the browser drags no image.
  fills: { width: "100%", height: "100%", pointerEvents: "none" },
  whole: { width: "100%", height: "100%" },
  over: { opacity: 0, pointerEvents: "box-none" },
});

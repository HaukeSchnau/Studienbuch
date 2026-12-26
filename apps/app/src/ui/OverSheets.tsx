import type { ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";

/**
 * A layer over the whole window, the system's sheet included, that lets every touch through. iOS
 * presents a sheet above the app's own views, so the layer goes into the window itself, and lies over
 * the sheets that show by then. On Android it stands after the stack in the root layout.
 */
export function OverSheets({ children }: { readonly children: ReactNode }) {
  const layer = (
    <View pointerEvents="none" style={styles.layer}>
      {children}
    </View>
  );

  return Platform.OS === "ios" ? (
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
      {layer}
    </FullWindowOverlay>
  ) : (
    layer
  );
}

const styles = StyleSheet.create({
  layer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
});

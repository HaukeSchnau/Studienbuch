import { usePanGesture, useTapGesture } from "react-native-gesture-handler";
import { useAnimatedScrollHandler } from "react-native-reanimated";

export const useDrag = (enabled: boolean) =>
  usePanGesture({
    enabled,
    // oxlint-disable-next-line studienbuch/no-spread-in-worklet-hook -- fixture: a setting that is only there at times
    ...(enabled ? { hitSlop: { top: 0 } } : null),
  });

export const useScrolled = (handlers: { readonly onScroll: () => void }) =>
  // oxlint-disable-next-line studienbuch/no-spread-in-worklet-hook -- fixture: handlers from outside
  useAnimatedScrollHandler({ ...handlers });

// No directive: the field is written out, and a spread one level down is fine.
export const useTap = (slop: { readonly top: number }, enabled: boolean) =>
  useTapGesture({ enabled, hitSlop: enabled ? { ...slop, left: 0 } : undefined });

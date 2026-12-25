import { type ComponentRef, createContext, type RefObject, useRef } from "react";
import type { ScrollView } from "react-native";

/** The scroll view around a step's content, for what opens in it and has to come into view. */
export const Scroll = createContext<RefObject<ComponentRef<typeof ScrollView> | null>>({
  current: null,
});

/** The ref of a scroll view that hands itself to its content through {@link Scroll}. */
export const useScroll = () => useRef<ComponentRef<typeof ScrollView>>(null);

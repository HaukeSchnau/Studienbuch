import { type ComponentRef, createContext, type RefObject } from "react";
import type { ScrollView } from "react-native";

/** The scroll view around a step's content, for what opens in it and has to come into view. */
export const Scroll = createContext<RefObject<ComponentRef<typeof ScrollView> | null>>({
  current: null,
});

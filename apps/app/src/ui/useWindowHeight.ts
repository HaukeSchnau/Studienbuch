import { useWindowDimensions } from "react-native";

/** The window's height, whether a keyboard covers part of it or not (useWindowHeight.web.ts). */
export const useWindowHeight = () => useWindowDimensions().height;

// oxlint-disable-next-line studienbuch/import-boundaries -- fixture: haptics past the service
import { selectionAsync } from "expo-haptics";
// oxlint-disable-next-line studienbuch/import-boundaries -- fixture: a pressable that doesn't give way
import { Pressable } from "react-native";

export const tick = selectionAsync;
export const Cell = Pressable;
